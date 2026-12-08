package domain

import (
	"strings"
	"testing"
)

func TestIssueIdentityBlockTAPD(t *testing.T) {
	issue := Issue{
		ID:     "tapd-1010000000100001887",
		Source: "tapd",
		ExternalRef: &ExternalRef{
			Source:       "tapd",
			ExternalID:   "1010000000100001887",
			ExternalType: "story",
			ExternalURL:  "https://tapd.example.com/tapd_fe/10000000/story/detail/1010000000100001887",
		},
	}
	got := issue.IdentityBlock()
	for _, want := range []string{
		"Requirement identity:",
		"Platform work item: tapd-1010000000100001887",
		"Source: TAPD",
		"Type: story",
		"External ID: 1010000000100001887",
		"https://tapd.example.com/tapd_fe/10000000/story/detail/1010000000100001887",
	} {
		if !strings.Contains(got, want) {
			t.Fatalf("identity block missing %q:\n%s", want, got)
		}
	}
	if strings.Contains(got, "write-back") || strings.Contains(got, "write back") {
		t.Fatalf("identity block must not instruct write-back:\n%s", got)
	}
}

func TestIssueIdentityBlockLocal(t *testing.T) {
	got := Issue{ID: "iss-local"}.IdentityBlock()
	if !strings.Contains(got, "Source: Local") || !strings.Contains(got, "External ID: None") || strings.Contains(got, "write-back") || strings.Contains(got, "write back") {
		t.Fatalf("local identity:\n%s", got)
	}
}
