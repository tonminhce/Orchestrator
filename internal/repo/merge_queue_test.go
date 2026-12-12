package repo

import (
	"agentflow/internal/domain"
	"testing"
	"time"
)

func TestMergeQueueRepoConfigEnqueuePromoteAndSummary(t *testing.T) {
	s, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)

	def := s.MergeQueueConfig("proj-mq")
	if def.Enabled || def.Mode != domain.MergeQueueModeOrqestra || def.TargetBranch != "main" {
		t.Fatalf("unexpected default merge queue config: %+v", def)
	}

	savedCfg, err := s.SaveMergeQueueConfig(domain.MergeQueueConfig{
		ProjectID:                "proj-mq",
		Enabled:                  true,
		Mode:                     domain.MergeQueueModeGitLabTrain,
		TargetBranch:             "develop",
		AutoEnqueueOnShip:        true,
		AutoEnqueueOnApprove:     true,
		RequireHoldoutGreen:      true,
		RequireCIGreen:           true,
		SpecAwareConflictResolve: true,
		MaxConflictRetries:       3,
		SpeculativeBatchSize:     4,
		NotifyTelegram:           true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !savedCfg.Enabled || savedCfg.Mode != domain.MergeQueueModeGitLabTrain || savedCfg.TargetBranch != "develop" {
		t.Fatalf("unexpected saved merge queue config: %+v", savedCfg)
	}

	// Enqueue first MR and verify idempotency on duplicate active enqueue.
	it1, created1, err := s.EnqueueMergeQueueItem(domain.MergeQueueItem{
		ProjectID:    "proj-mq",
		TargetBranch: "develop",
		MRURL:        "https://gitlab.corp.local/novapay/checkout/-/merge_requests/101",
		MRProject:    "novapay/checkout",
		MRIID:        101,
		Title:        "Fix JPY zero-decimal rounding",
		AutonomyTier: domain.AutonomyShip,
	})
	if err != nil || !created1 || it1.Position != 1 {
		t.Fatalf("first enqueue failed: item=%+v created=%v err=%v", it1, created1, err)
	}
	dup, createdDup, err := s.EnqueueMergeQueueItem(domain.MergeQueueItem{
		ProjectID: "proj-mq",
		MRURL:     "https://gitlab.corp.local/novapay/checkout/-/merge_requests/101",
	})
	if err != nil || createdDup || dup.ID != it1.ID {
		t.Fatalf("duplicate enqueue must be idempotent: item=%+v created=%v err=%v", dup, createdDup, err)
	}

	// Enqueue second MR and promote it ahead of the first.
	it2, created2, err := s.EnqueueMergeQueueItem(domain.MergeQueueItem{
		ProjectID:    "proj-mq",
		TargetBranch: "develop",
		MRURL:        "https://gitlab.corp.local/novapay/checkout/-/merge_requests/102",
		MRProject:    "novapay/checkout",
		MRIID:        102,
		Title:        "Hotfix 3DS timeout",
		AutonomyTier: domain.AutonomyShow,
	})
	if err != nil || !created2 || it2.Position != 2 {
		t.Fatalf("second enqueue failed: item=%+v created=%v err=%v", it2, created2, err)
	}
	if _, err := s.PromoteMergeQueueItem(it2.ID); err != nil {
		t.Fatal(err)
	}
	ordered := s.MergeQueueItems("proj-mq", true, 20)
	if len(ordered) != 2 || ordered[0].ID != it2.ID {
		t.Fatalf("expected promoted item first, got %+v", ordered)
	}

	// Mark item 2 as conflict and item 1 as merged; verify summary counts.
	it2.Status = domain.MergeQueueStatusConflict
	it2.ConflictFiles = []string{"internal/fx/rounding.go", "internal/ledger/settle.go"}
	if _, err := s.UpdateMergeQueueItem(it2); err != nil {
		t.Fatal(err)
	}
	it1.Status = domain.MergeQueueStatusMerged
	it1.MergedAt = time.Now().UTC()
	if _, err := s.UpdateMergeQueueItem(it1); err != nil {
		t.Fatal(err)
	}

	sum := s.MergeQueueSummary([]string{"proj-mq"}, time.Now().UTC())
	if !sum.Enabled || sum.Mode != domain.MergeQueueModeGitLabTrain || sum.Conflict != 1 || sum.Merged24h != 1 || sum.ActiveTotal != 1 {
		t.Fatalf("unexpected merge queue summary: %+v", sum)
	}
}
