package engine

import (
	"context"
	"errors"
	"sync"
)

// RunUpdateEvent notifies peer Engine instances that a workflow run advanced
// to a new revision in the shared store, enabling zero-poll SSE fan-out.
type RunUpdateEvent struct {
	RunID      string `json:"runId"`
	Revision   int    `json:"revision"`
	InstanceID string `json:"instanceId,omitempty"`
}

// RunEventBus distributes live run update notifications across API and worker
// Engine instances. When Healthy() is false, Engine falls back to batched
// RunRevisions polling until connectivity recovers.
type RunEventBus interface {
	PublishRunUpdate(ctx context.Context, ev RunUpdateEvent) error
	SubscribeRunUpdates(ctx context.Context, handler func(RunUpdateEvent), onReconnect func()) error
	Healthy() bool
	Close() error
}

type memBusSub struct {
	handler     func(RunUpdateEvent)
	onReconnect func()
}

// MemoryRunEventBus is an in-process RunEventBus connecting multiple Engine
// instances in tests and single-process topologies, with health toggling to
// simulate partition recovery.
type MemoryRunEventBus struct {
	mu      sync.Mutex
	closed  bool
	healthy bool
	nextID  uint64
	subs    map[uint64]memBusSub
	done    chan struct{}
}

// NewMemoryRunEventBus returns an active, healthy in-process RunEventBus.
func NewMemoryRunEventBus() *MemoryRunEventBus {
	return &MemoryRunEventBus{
		healthy: true,
		subs:    map[uint64]memBusSub{},
		done:    make(chan struct{}),
	}
}

func (b *MemoryRunEventBus) PublishRunUpdate(ctx context.Context, ev RunUpdateEvent) error {
	if ctx != nil {
		if err := ctx.Err(); err != nil {
			return err
		}
	}
	b.mu.Lock()
	if b.closed {
		b.mu.Unlock()
		return errors.New("event bus closed")
	}
	if !b.healthy {
		b.mu.Unlock()
		return errors.New("event bus unhealthy")
	}
	handlers := make([]func(RunUpdateEvent), 0, len(b.subs))
	for _, sub := range b.subs {
		if sub.handler != nil {
			handlers = append(handlers, sub.handler)
		}
	}
	b.mu.Unlock()

	for _, h := range handlers {
		h(ev)
	}
	return nil
}

func (b *MemoryRunEventBus) SubscribeRunUpdates(ctx context.Context, handler func(RunUpdateEvent), onReconnect func()) error {
	if ctx == nil {
		ctx = context.Background()
	}
	b.mu.Lock()
	if b.closed {
		b.mu.Unlock()
		return errors.New("event bus closed")
	}
	b.nextID++
	id := b.nextID
	b.subs[id] = memBusSub{handler: handler, onReconnect: onReconnect}
	done := b.done
	b.mu.Unlock()

	defer func() {
		b.mu.Lock()
		delete(b.subs, id)
		b.mu.Unlock()
	}()

	select {
	case <-ctx.Done():
		return nil
	case <-done:
		return nil
	}
}

// SetHealthy toggles the bus health state. Transitioning from false to true
// triggers onReconnect callbacks so subscribed Engines catch up missed state.
func (b *MemoryRunEventBus) SetHealthy(healthy bool) {
	b.mu.Lock()
	prev := b.healthy
	b.healthy = healthy
	var callbacks []func()
	if !prev && healthy && !b.closed {
		callbacks = make([]func(), 0, len(b.subs))
		for _, sub := range b.subs {
			if sub.onReconnect != nil {
				callbacks = append(callbacks, sub.onReconnect)
			}
		}
	}
	b.mu.Unlock()

	for _, cb := range callbacks {
		cb()
	}
}

func (b *MemoryRunEventBus) Healthy() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	return !b.closed && b.healthy
}

func (b *MemoryRunEventBus) Close() error {
	b.mu.Lock()
	if b.closed {
		b.mu.Unlock()
		return nil
	}
	b.closed = true
	b.healthy = false
	close(b.done)
	clear(b.subs)
	b.mu.Unlock()
	return nil
}
