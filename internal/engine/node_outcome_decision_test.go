package engine

import (
	"errors"
	"fmt"
	"testing"

	"agentflow/internal/domain"
	"agentflow/internal/runtime"
)

func TestDecideNodeFailureTable(t *testing.T) {
	t.Parallel()
	baseNode := domain.WorkflowNode{ID: "review", MaxAttempts: 3, RejectTo: "impl", MaxReworks: 2}
	runWithTarget := func(gen, targetReworks int) domain.Run {
		return domain.Run{
			Generation: gen,
			Nodes: map[string]*domain.NodeRun{
				"impl":   {NodeID: "impl", Status: "succeeded", ReworkCount: targetReworks},
				"review": {NodeID: "review", Status: "running", Attempt: 1, ChildRunID: "child-1"},
			},
		}
	}

	cases := []struct {
		name              string
		node              domain.WorkflowNode
		run               domain.Run
		nr                *domain.NodeRun
		generation        int
		attempt           int
		err               error
		allowReject       bool
		wantCommit        bool
		wantStatus        string
		wantEventType     string
		wantClearChild    bool
		wantAutoReject    bool
		wantRecoveryState string
	}{
		{
			name:       "stale generation rejected",
			node:       baseNode,
			run:        runWithTarget(2, 0),
			nr:         &domain.NodeRun{NodeID: "review", Status: "running", Attempt: 1},
			generation: 1,
			attempt:    1,
			err:        errors.New("boom"),
			wantCommit: false,
		},
		{
			name:       "stale attempt rejected",
			node:       baseNode,
			run:        runWithTarget(1, 0),
			nr:         &domain.NodeRun{NodeID: "review", Status: "running", Attempt: 2},
			generation: 1,
			attempt:    1,
			err:        errors.New("boom"),
			wantCommit: false,
		},
		{
			name:       "non-inflight status rejected",
			node:       baseNode,
			run:        runWithTarget(1, 0),
			nr:         &domain.NodeRun{NodeID: "review", Status: "waiting_approval", Attempt: 1},
			generation: 1,
			attempt:    1,
			err:        errors.New("boom"),
			wantCommit: false,
		},
		{
			name:           "retryable error schedules retry and clears child",
			node:           baseNode,
			run:            runWithTarget(1, 0),
			nr:             &domain.NodeRun{NodeID: "review", Status: "running", Attempt: 1, ChildRunID: "child-1"},
			generation:     1,
			attempt:        1,
			err:            errors.New("transient failure"),
			allowReject:    false,
			wantCommit:     true,
			wantStatus:     "pending",
			wantEventType:  "node.retry",
			wantClearChild: true,
		},
		{
			name:              "max turns is not retried",
			node:              baseNode,
			run:               runWithTarget(1, 0),
			nr:                &domain.NodeRun{NodeID: "review", Status: "running", Attempt: 1},
			generation:        1,
			attempt:           1,
			err:               runtime.ErrMaxTurns,
			allowReject:       false,
			wantCommit:        true,
			wantStatus:        "failed",
			wantEventType:     "node.failed",
			wantRecoveryState: domain.RunRecoveryNone,
		},
		{
			name:              "wrapped recovery state is preserved",
			node:              baseNode,
			run:               runWithTarget(1, 0),
			nr:                &domain.NodeRun{NodeID: "review", Status: "running", Attempt: 1},
			generation:        1,
			attempt:           1,
			err:               domain.WithRunRecovery(runtime.ErrMaxTurns, domain.RunRecoveryRetryDecision),
			allowReject:       false,
			wantCommit:        true,
			wantStatus:        "failed",
			wantEventType:     "node.failed",
			wantRecoveryState: domain.RunRecoveryRetryDecision,
		},
		{
			name:           "gate rework verdict skips local retry and auto-rejects",
			node:           baseNode,
			run:            runWithTarget(1, 1),
			nr:             &domain.NodeRun{NodeID: "review", Status: "running", Attempt: 1, GateResult: &domain.GateResult{Decision: "rework"}},
			generation:     1,
			attempt:        1,
			err:            errors.New("verification rejected"),
			allowReject:    true,
			wantCommit:     true,
			wantStatus:     "failed",
			wantEventType:  "node.failed",
			wantAutoReject: true,
		},
		{
			name:              "gate rework verdict with exhausted budget parks at approval",
			node:              baseNode,
			run:               runWithTarget(1, 2),
			nr:                &domain.NodeRun{NodeID: "review", Status: "running", Attempt: 1, GateResult: &domain.GateResult{Decision: "rework"}},
			generation:        1,
			attempt:           1,
			err:               errors.New("still broken"),
			allowReject:       true,
			wantCommit:        true,
			wantStatus:        "waiting_approval",
			wantEventType:     "gate.waiting",
			wantAutoReject:    false,
			wantRecoveryState: domain.RunRecoveryNone,
		},
		{
			name:           "workspace control configuration failure never retries or auto-rejects",
			node:           baseNode,
			run:            runWithTarget(1, 0),
			nr:             &domain.NodeRun{NodeID: "review", Status: "running", Attempt: 1},
			generation:     1,
			attempt:        1,
			err:            fmt.Errorf("%w: bad control URL", ErrWorkspaceControlConfiguration),
			allowReject:    true,
			wantCommit:     true,
			wantStatus:     "failed",
			wantEventType:  "node.failed",
			wantAutoReject: false,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			got := decideNodeFailure(tc.node, tc.run, tc.nr, tc.generation, tc.attempt, tc.err, tc.allowReject)
			if got.commit != tc.wantCommit {
				t.Fatalf("commit=%v, want %v", got.commit, tc.wantCommit)
			}
			if !tc.wantCommit {
				return
			}
			if got.nextStatus != tc.wantStatus {
				t.Fatalf("nextStatus=%q, want %q", got.nextStatus, tc.wantStatus)
			}
			if got.eventType != tc.wantEventType {
				t.Fatalf("eventType=%q, want %q", got.eventType, tc.wantEventType)
			}
			if got.clearChildRunID != tc.wantClearChild {
				t.Fatalf("clearChildRunID=%v, want %v", got.clearChildRunID, tc.wantClearChild)
			}
			if got.triggerAutoReject != tc.wantAutoReject {
				t.Fatalf("triggerAutoReject=%v, want %v", got.triggerAutoReject, tc.wantAutoReject)
			}
			if tc.wantRecoveryState != "" && got.recoveryState != tc.wantRecoveryState {
				t.Fatalf("recoveryState=%q, want %q", got.recoveryState, tc.wantRecoveryState)
			}
		})
	}
}

func FuzzDecideNodeFailure(f *testing.F) {
	f.Add(1, 1, 3, 2, 0, true, true, "running", "rework", "boom")
	f.Add(2, 1, 1, 1, 1, false, false, "pending_input", "", "verification failed")
	f.Fuzz(func(t *testing.T, gen, attempt, maxAttempts, maxReworks, reworks int, allowReject, hasTarget bool, status, decision, msg string) {
		node := domain.WorkflowNode{ID: "n1", MaxAttempts: maxAttempts, MaxReworks: maxReworks}
		nodes := map[string]*domain.NodeRun{}
		if hasTarget {
			node.RejectTo = "target"
			nodes["target"] = &domain.NodeRun{NodeID: "target", Status: "succeeded", ReworkCount: reworks}
		}
		nr := &domain.NodeRun{NodeID: "n1", Status: status, Attempt: attempt}
		if decision != "" {
			nr.GateResult = &domain.GateResult{Decision: decision}
		}
		nodes["n1"] = nr
		run := domain.Run{Generation: gen, Nodes: nodes}

		got := decideNodeFailure(node, run, nr, gen, attempt, errors.New(msg), allowReject)
		if !got.commit {
			if got.triggerAutoReject || got.nextStatus != "" {
				t.Fatalf("uncommitted transition leaked side effects: %+v", got)
			}
			return
		}
		switch got.nextStatus {
		case "pending", "waiting_approval", "failed":
		default:
			t.Fatalf("invalid nextStatus %q", got.nextStatus)
		}
		if got.triggerAutoReject && (got.nextStatus != "failed" || node.RejectTo == "") {
			t.Fatalf("invalid auto-reject invariant: %+v", got)
		}
	})
}
