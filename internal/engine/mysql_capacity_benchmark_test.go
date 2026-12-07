package engine

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/repo"
	rt "agentflow/internal/runtime"

	"gorm.io/gorm"
)

type mysqlCapacityCluster struct {
	workers []*Engine
	stores  []*repo.Store
	api     *Engine
	apiDB   *repo.Store
	bus     *MemoryRunEventBus
	runIDs  []string
	prefix  string
}

func openMySQLCapacityCluster(tb testing.TB, workerCount, runCount, maxConnsPerStore int) *mysqlCapacityCluster {
	tb.Helper()
	dsn := strings.TrimSpace(os.Getenv("AGENTFLOW_TEST_MYSQL_DSN"))
	if dsn == "" {
		tb.Skip("AGENTFLOW_TEST_MYSQL_DSN is not set")
	}

	prefix := fmt.Sprintf("mcap-%d-", time.Now().UnixNano())
	stores := make([]*repo.Store, 0, workerCount)
	workers := make([]*Engine, 0, workerCount)
	bus := NewMemoryRunEventBus()
	ctx, cancelBus := context.WithCancel(context.Background())

	apiStore, err := repo.Open(dsn)
	if err != nil {
		cancelBus()
		_ = bus.Close()
		tb.Fatalf("open api mysql store: %v", err)
	}
	if sqlDB, err := apiStore.DB.DB(); err == nil {
		sqlDB.SetMaxOpenConns(maxConnsPerStore)
		sqlDB.SetMaxIdleConns(maxConnsPerStore / 2)
	}
	api := New(apiStore, rt.NewManager(filepath.Join(tb.TempDir(), "api-ws")))
	api.ConfigureExecution("mysql-api", "mysql-api", 2*time.Minute, false)
	api.ConfigureEventBus(ctx, bus)

	for i := 0; i < workerCount; i++ {
		st, err := repo.Open(dsn)
		if err != nil {
			cancelBus()
			_ = bus.Close()
			for _, openSt := range stores {
				openSt.Close()
			}
			apiStore.Close()
			tb.Fatalf("open worker-%d mysql store: %v", i, err)
		}
		if sqlDB, err := st.DB.DB(); err == nil {
			sqlDB.SetMaxOpenConns(maxConnsPerStore)
			sqlDB.SetMaxIdleConns(maxConnsPerStore / 2)
		}
		w := New(st, rt.NewManager(filepath.Join(tb.TempDir(), fmt.Sprintf("worker-%d-ws", i))))
		w.ConfigureExecution(fmt.Sprintf("mysql-worker-%d", i), fmt.Sprintf("mysql-host-%d", i), 2*time.Minute, true)
		w.ConfigureEventBus(ctx, bus)
		stores = append(stores, st)
		workers = append(workers, w)
	}

	tb.Cleanup(func() {
		cancelBus()
		_ = bus.Close()
		for _, table := range []string{"run_logs", "run_telemetry", "run_events", "run_artifacts", "run_evals", "run_previews", "run_nodes"} {
			_ = apiStore.DB.Exec("DELETE FROM "+table+" WHERE run_id LIKE ?", prefix+"%").Error
		}
		_ = apiStore.DB.Exec("DELETE FROM runs WHERE id LIKE ?", prefix+"%").Error
		for _, st := range stores {
			st.Close()
		}
		apiStore.Close()
	})

	runIDs := make([]string, runCount)
	leaseUntil := time.Now().UTC().Add(15 * time.Minute)
	var seedErr atomic.Value
	var seedIdx atomic.Int64
	var seedWG sync.WaitGroup
	const seedConcurrency = 16
	for g := 0; g < seedConcurrency; g++ {
		seedWG.Add(1)
		go func() {
			defer seedWG.Done()
			for {
				idx := int(seedIdx.Add(1) - 1)
				if idx >= runCount {
					return
				}
				id := fmt.Sprintf("%s%04d", prefix, idx)
				runIDs[idx] = id
				workerIdx := idx % workerCount
				st := stores[workerIdx]
				err := st.PutRun(domain.Run{
					ID:                id,
					WorkflowID:        "wf-mysql-cap",
					Status:            "running",
					ConcurrencyExempt: true,
					OwnerInstanceID:   fmt.Sprintf("mysql-worker-%d", workerIdx),
					Generation:        1,
					LeaseUntil:        leaseUntil,
					Nodes: map[string]*domain.NodeRun{
						"plan":  {NodeID: "plan", Status: "succeeded", Attempt: 1, Output: "planned"},
						"build": {NodeID: "build", Status: "running", Attempt: 1},
						"test":  {NodeID: "test", Status: "pending"},
					},
				})
				if err != nil {
					seedErr.CompareAndSwap(nil, err)
					return
				}
			}
		}()
	}
	seedWG.Wait()
	if v := seedErr.Load(); v != nil {
		tb.Fatalf("seed MySQL runs: %v", v)
	}

	return &mysqlCapacityCluster{
		workers: workers,
		stores:  stores,
		api:     api,
		apiDB:   apiStore,
		bus:     bus,
		runIDs:  runIDs,
		prefix:  prefix,
	}
}

func TestMySQLCapacity1000ConcurrentRunsMultiWorker(t *testing.T) {
	const (
		workerCount   = 4
		runCount      = 1000
		watchedRuns   = 100
		subsPerRun    = 5
		gorosPerWorkr = 8
	)
	cluster := openMySQLCapacityCluster(t, workerCount, runCount, 24)

	// Attach 500 SSE subscribers on apiEngine across the first 100 runs.
	subChans := make([][]<-chan domain.Run, watchedRuns)
	cancels := make([]func(), 0, watchedRuns*subsPerRun)
	for i := 0; i < watchedRuns; i++ {
		subChans[i] = make([]<-chan domain.Run, subsPerRun)
		for s := 0; s < subsPerRun; s++ {
			ch, cancel, err := cluster.api.Subscribe(cluster.runIDs[i])
			if err != nil {
				t.Fatalf("Subscribe(%s): %v", cluster.runIDs[i], err)
			}
			<-ch
			subChans[i][s] = ch
			cancels = append(cancels, cancel)
		}
	}
	defer func() {
		for _, c := range cancels {
			c()
		}
	}()

	var apiPollQueries atomic.Int64
	cbName := "test:mysql_cap_api_polls"
	if err := cluster.apiDB.DB.Callback().Query().After("gorm:query").Register(cbName, func(tx *gorm.DB) {
		if tx.Statement != nil && tx.Statement.Table == "runs" {
			sqlLower := strings.ToLower(tx.Statement.SQL.String())
			if strings.Contains(sqlLower, "revision") && strings.Contains(sqlLower, "id in") {
				apiPollQueries.Add(1)
			}
		}
	}); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = cluster.apiDB.DB.Callback().Query().Remove(cbName) }()

	latencies := make([]time.Duration, runCount)
	var failCount atomic.Int64
	var firstErr atomic.Value

	startAll := time.Now()
	var wg sync.WaitGroup
	totalGoroutines := workerCount * gorosPerWorkr
	for g := 0; g < totalGoroutines; g++ {
		wg.Add(1)
		go func(slot int) {
			defer wg.Done()
			workerIdx := slot % workerCount
			w := cluster.workers[workerIdx]
			for idx := slot; idx < runCount; idx += totalGoroutines {
				// Route each run to its owning worker so lease ownership holds.
				ownWorker := cluster.workers[idx%workerCount]
				_ = w
				runID := cluster.runIDs[idx]
				for k := 0; k < 3; k++ {
					ownWorker.enqueueObservation(runID, "build", domain.TelemetryEvent{
						Category: "tool",
						Name:     "tool.call",
						Phase:    "finish",
						Message:  fmt.Sprintf("step-%d", k),
					})
				}
				t0 := time.Now()
				ok, err := ownWorker.updateRunAtErr(runID, false, func(r *domain.Run) {
					r.ToolCalls++
					r.Nodes["build"].Activity = "mysql-multi-worker-done"
				})
				latencies[idx] = time.Since(t0)
				if !ok || err != nil {
					failCount.Add(1)
					firstErr.CompareAndSwap(nil, fmt.Sprintf("run=%s ok=%v err=%v", runID, ok, err))
				}
			}
		}(g)
	}
	wg.Wait()
	elapsed := time.Since(startAll)

	if fails := failCount.Load(); fails > 0 {
		t.Fatalf("%d/%d concurrent MySQL run updates failed (first: %v)", fails, runCount, firstErr.Load())
	}

	// Verify all 500 SSE subscribers on apiEngine received Revision >= 2 via RunEventBus.
	for i := 0; i < watchedRuns; i++ {
		for s := 0; s < subsPerRun; s++ {
			select {
			case got := <-subChans[i][s]:
				if got.Revision < 2 || got.Nodes["build"] == nil || got.Nodes["build"].Activity != "mysql-multi-worker-done" {
					t.Fatalf("subscriber (%d,%d) got stale snapshot rev=%d", i, s, got.Revision)
				}
			case <-time.After(5 * time.Second):
				t.Fatalf("subscriber (%d,%d) timed out waiting for RunEventBus push", i, s)
			}
		}
	}

	// Spot-check persistence integrity across all 1,000 runs.
	var persistedRuns int64
	if err := cluster.apiDB.DB.Table("runs").
		Where("id LIKE ? AND revision = 2 AND telemetry_sequence = 3", cluster.prefix+"%").
		Count(&persistedRuns).Error; err != nil {
		t.Fatal(err)
	}
	if persistedRuns != runCount {
		t.Fatalf("persisted runs at revision=2 & telemetry_sequence=3 = %d, want %d", persistedRuns, runCount)
	}

	if polls := apiPollQueries.Load(); polls != 0 {
		t.Fatalf("expected 0 RunRevisions fallback polls on apiEngine with healthy RunEventBus, got %d", polls)
	}

	slices.Sort(latencies)
	p50 := latencies[len(latencies)*50/100]
	p95 := latencies[len(latencies)*95/100]
	p99 := latencies[len(latencies)*99/100]
	throughput := float64(runCount) / elapsed.Seconds()
	t.Logf("mysql_1000_runs: workers=%d runs=%d subs=%d total=%s throughput=%.1f_runs/s p50=%s p95=%s p99=%s api_polls=%d",
		workerCount, runCount, watchedRuns*subsPerRun, elapsed, throughput, p50, p95, p99, apiPollQueries.Load())
}

func BenchmarkMySQLCapacity1000RunsConcurrentUpdate(b *testing.B) {
	const (
		workerCount   = 4
		runCount      = 1000
		gorosPerWorkr = 8
	)
	cluster := openMySQLCapacityCluster(b, workerCount, runCount, 24)
	totalGoroutines := workerCount * gorosPerWorkr

	b.ReportAllocs()
	b.ResetTimer()
	for iter := 0; iter < b.N; iter++ {
		var wg sync.WaitGroup
		var failCount atomic.Int64
		for g := 0; g < totalGoroutines; g++ {
			wg.Add(1)
			go func(slot int) {
				defer wg.Done()
				for idx := slot; idx < runCount; idx += totalGoroutines {
					ownWorker := cluster.workers[idx%workerCount]
					ok, err := ownWorker.updateRunAtErr(cluster.runIDs[idx], false, func(r *domain.Run) {
						r.ToolCalls++
						r.Nodes["build"].Activity = "bench-step"
					})
					if !ok || err != nil {
						failCount.Add(1)
					}
				}
			}(g)
		}
		wg.Wait()
		if fails := failCount.Load(); fails > 0 {
			b.Fatalf("%d run updates failed in iter %d", fails, iter)
		}
	}
	b.ReportMetric(float64(runCount*b.N)/b.Elapsed().Seconds(), "runs/s")
}
