package engine

import (
	"agentflow/internal/domain"
	"context"
	"fmt"
	"log"
	"sync"
	"time"
)

type runSubscription struct {
	subscribers  map[chan domain.Run]struct{}
	lastRevision int
}

func (e *Engine) lockRunState(runID string) func() {
	return e.stateLocks.lock(runID)
}

func (e *Engine) updateRun(id string, mutate func(*domain.Run)) {
	_ = e.updateRunAt(id, false, mutate)
}

// updateRunErr is updateRun for callers that must react to a failed write,
// such as a LOOP node whose artifact handoff did not reach the store.
func (e *Engine) updateRunErr(id string, mutate func(*domain.Run)) error {
	_, err := e.updateRunAtErr(id, false, mutate)
	return err
}

func (e *Engine) updateRunSettling(id string, mutate func(*domain.Run)) bool {
	return e.updateRunAt(id, true, mutate)
}

func (e *Engine) updateRunAt(id string, allowExpiredLease bool, mutate func(*domain.Run)) bool {
	updated, _ := e.updateRunAtErr(id, allowExpiredLease, mutate)
	return updated
}

// updateRunAtErr reports whether the run was stored and, when the store
// rejected the write, that error. A skipped update (missing run or a lease
// held elsewhere) is not an error.
func (e *Engine) updateRunAtErr(id string, allowExpiredLease bool, mutate func(*domain.Run)) (bool, error) {
	return e.updateRunAfterCheck(id, allowExpiredLease, nil, mutate)
}

// updateRunAfterCheck also allows a caller to handle a snapshot with a
// guarded header update before taking observations or writing the full run.
func (e *Engine) updateRunAfterCheck(id string, allowExpiredLease bool, check func(domain.Run) (handled, updated bool, err error), mutate func(*domain.Run)) (bool, error) {
	unlock := e.lockRunState(id)
	defer unlock()
	r, ok := e.repo.RunProgress(id)
	if !ok {
		_ = e.takePendingObservations(id)
		return false, nil
	}
	if isLiveStatus(r.Status) && r.OwnerInstanceID != "" && !e.ownsRun(r) && !allowExpiredLease {
		_ = e.takePendingObservations(id)
		return false, nil
	}
	if check != nil {
		if handled, updated, err := check(r); handled {
			unlock()
			if updated {
				e.publish(id)
			}
			return updated, err
		}
	}
	pending := e.takePendingObservations(id)
	if mutate == nil && len(pending) == 0 {
		return true, nil
	}
	for _, item := range pending {
		e.applyObservation(&r, item.nodeID, item.event)
	}
	wasSucceeded := r.Status == "succeeded"
	if mutate != nil {
		mutate(&r)
	}
	if err := e.repo.PutRun(r); err != nil {
		code := runWriteLockErrorCode(err)
		if len(pending) > 0 && (code == mysqlLockWaitTimeout || code == mysqlDeadlock) {
			// Restore the rolled-back observations ahead of newer observations.
			e.restorePendingObservations(id, pending)
		}
		log.Printf("put run %s: %v", id, err)
		return false, err
	}
	unlock()
	committedRev := r.Revision + 1
	if e.hasSubscribers(id) {
		if current, ok := e.repo.RunStreamView(id); ok {
			if current.Revision > committedRev {
				committedRev = current.Revision
			}
			e.publishRun(current)
		}
	}
	e.notifyEventBus(id, committedRev)
	if !wasSucceeded && r.Status == "succeeded" && r.ExecutionContext.ParentRunID == "" && !r.IsWorkspace() {
		e.wakeRunClaimLoop()
	}
	return true, nil
}

func (e *Engine) hasSubscribers(runID string) bool {
	e.subMu.Lock()
	sub := e.subs[runID]
	ok := sub != nil && len(sub.subscribers) > 0
	e.subMu.Unlock()
	return ok
}

// Subscribe provides provider-neutral live run snapshots. Slow clients receive
// the newest state rather than blocking execution workers.
func (e *Engine) Subscribe(runID string) (<-chan domain.Run, func(), error) {
	current, ok := e.repo.RunStreamView(runID)
	if !ok {
		return nil, nil, fmt.Errorf("run not found")
	}
	ch := make(chan domain.Run, 1)
	ch <- current

	e.subMu.Lock()
	if e.subs == nil {
		e.subs = map[string]*runSubscription{}
	}
	sub := e.subs[runID]
	if sub == nil {
		sub = &runSubscription{
			subscribers:  map[chan domain.Run]struct{}{},
			lastRevision: current.Revision,
		}
		e.subs[runID] = sub
	} else if current.Revision > sub.lastRevision {
		sub.lastRevision = current.Revision
	}
	sub.subscribers[ch] = struct{}{}
	if !e.subPollRunning {
		stop := make(chan struct{})
		e.subPollStop = stop
		e.subPollRunning = true
		go e.pollSubscriptions(stop)
	}
	e.subMu.Unlock()

	var once sync.Once
	cancel := func() {
		once.Do(func() {
			e.subMu.Lock()
			if sub := e.subs[runID]; sub != nil {
				if _, exists := sub.subscribers[ch]; exists {
					delete(sub.subscribers, ch)
					close(ch)
				}
				if len(sub.subscribers) == 0 {
					delete(e.subs, runID)
				}
			}
			if len(e.subs) == 0 && e.subPollRunning {
				close(e.subPollStop)
				e.subPollStop = nil
				e.subPollRunning = false
			}
			e.subMu.Unlock()
		})
	}
	return ch, cancel, nil
}

const subscriptionPollInterval = 500 * time.Millisecond

func (e *Engine) pollSubscriptions(stop <-chan struct{}) {
	ticker := time.NewTicker(subscriptionPollInterval)
	defer ticker.Stop()
	for {
		select {
		case <-stop:
			return
		case <-ticker.C:
			if e.eventBusHealthy() {
				continue
			}
			e.pollSubscriptionsOnce()
		}
	}
}

func (e *Engine) pollSubscriptionsOnce() {
	e.subMu.Lock()
	if len(e.subs) == 0 {
		e.subMu.Unlock()
		return
	}
	watched := make(map[string]int, len(e.subs))
	ids := make([]string, 0, len(e.subs))
	for runID, sub := range e.subs {
		if sub == nil || len(sub.subscribers) == 0 {
			continue
		}
		watched[runID] = sub.lastRevision
		ids = append(ids, runID)
	}
	e.subMu.Unlock()
	if len(ids) == 0 {
		return
	}

	latest := make(map[string]int, len(ids))
	const batchSize = 500
	for start := 0; start < len(ids); start += batchSize {
		end := min(start+batchSize, len(ids))
		revs := e.repo.RunRevisions(ids[start:end])
		if revs == nil {
			continue
		}
		for id, rev := range revs {
			latest[id] = rev
		}
	}

	for runID, knownRev := range watched {
		latestRev, exists := latest[runID]
		if !exists || latestRev <= knownRev {
			continue
		}
		e.subMu.Lock()
		sub := e.subs[runID]
		stillChanged := sub != nil && len(sub.subscribers) > 0 && latestRev > sub.lastRevision
		e.subMu.Unlock()
		if !stillChanged {
			continue
		}
		current, ok := e.repo.RunStreamView(runID)
		if !ok {
			continue
		}
		e.publishPolledRun(current)
	}
}

func (e *Engine) StartClaimLoop(ctx context.Context) {
	if ctx == nil {
		ctx = context.Background()
	}
	go func() {
		ticker := time.NewTicker(2 * time.Second)
		defer ticker.Stop()
		e.ResumeInterruptedRuns()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			case <-e.claimKick:
			}
			if !e.executes() {
				return
			}
			if resumed := e.ResumeInterruptedRuns(); len(resumed) > 0 {
				log.Printf("claimed %d run(s): %v", len(resumed), resumed)
			}
		}
	}()
}

func (e *Engine) wakeRunClaimLoop() {
	select {
	case e.claimKick <- struct{}{}:
	default:
	}
}

func (e *Engine) publish(runID string) {
	if !e.hasSubscribers(runID) {
		e.notifyEventBus(runID, 0)
		return
	}
	current, ok := e.repo.RunStreamView(runID)
	if !ok {
		return
	}
	e.publishRun(current)
	e.notifyEventBus(runID, current.Revision)
}

// ConfigureEventBus attaches an optional cross-instance RunEventBus for
// zero-poll SSE push across API and worker Engine processes.
func (e *Engine) ConfigureEventBus(ctx context.Context, bus RunEventBus) {
	if e == nil {
		return
	}
	if ctx == nil {
		ctx = context.Background()
	}
	e.eventBusMu.Lock()
	if e.eventBusCancel != nil {
		e.eventBusCancel()
		e.eventBusCancel = nil
	}
	e.eventBus = bus
	if bus == nil {
		e.eventBusMu.Unlock()
		return
	}
	busCtx, cancel := context.WithCancel(ctx)
	e.eventBusCancel = cancel
	e.eventBusMu.Unlock()
	go func() {
		_ = bus.SubscribeRunUpdates(busCtx, e.handleRemoteRunUpdate, e.pollSubscriptionsOnce)
	}()
}

func (e *Engine) currentInstanceID() string {
	e.mu.Lock()
	id := e.instanceID
	e.mu.Unlock()
	return id
}

func (e *Engine) eventBusHealthy() bool {
	e.eventBusMu.RLock()
	bus := e.eventBus
	e.eventBusMu.RUnlock()
	return bus != nil && bus.Healthy()
}

func (e *Engine) notifyEventBus(runID string, revision int) {
	if runID == "" {
		return
	}
	e.eventBusMu.RLock()
	bus := e.eventBus
	e.eventBusMu.RUnlock()
	if bus == nil {
		return
	}
	_ = bus.PublishRunUpdate(context.Background(), RunUpdateEvent{
		RunID:      runID,
		Revision:   revision,
		InstanceID: e.currentInstanceID(),
	})
}

func (e *Engine) handleRemoteRunUpdate(ev RunUpdateEvent) {
	if ev.RunID == "" {
		return
	}
	if ev.InstanceID != "" && ev.InstanceID == e.currentInstanceID() {
		return
	}
	e.subMu.Lock()
	sub := e.subs[ev.RunID]
	shouldFetch := sub != nil && len(sub.subscribers) > 0 && (ev.Revision <= 0 || ev.Revision > sub.lastRevision)
	e.subMu.Unlock()
	if !shouldFetch {
		return
	}
	if current, ok := e.repo.RunStreamView(ev.RunID); ok {
		e.publishPolledRun(current)
	}
}

func (e *Engine) publishRun(current domain.Run) {
	e.publishRunSnapshot(current, false)
}

func (e *Engine) publishPolledRun(current domain.Run) {
	e.publishRunSnapshot(current, true)
}

func (e *Engine) publishRunSnapshot(current domain.Run, requireNewer bool) {
	e.subMu.Lock()
	defer e.subMu.Unlock()
	sub := e.subs[current.ID]
	if sub == nil || len(sub.subscribers) == 0 {
		return
	}
	if requireNewer && current.Revision <= sub.lastRevision {
		return
	}
	if current.Revision < sub.lastRevision {
		return
	}
	if current.Revision > sub.lastRevision {
		sub.lastRevision = current.Revision
	}
	for ch := range sub.subscribers {
		select {
		case ch <- current:
		default:
			select {
			case <-ch:
			default:
			}
			select {
			case ch <- current:
			default:
			}
		}
	}
}
