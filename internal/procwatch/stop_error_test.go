package procwatch

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestStopErrorClassifiesCause(t *testing.T) {
	base := errors.New("signal: killed")
	opts := Options{Label: "Clone repository web", Stall: 90 * time.Second, StallEnv: "STALL_ENV", Timeout: 10 * time.Minute}
	cases := []struct {
		name    string
		cause   error
		stopped bool
		want    string
	}{
		{"stalled", errStalled, true, "Clone repository web produced no output for 1m30s; considered stalled and stopped (adjustable via STALL_ENV): signal: killed"},
		{"timeout", errTimeout, true, "Clone repository web exceeded 10m0s and did not finish; stopped: signal: killed"},
		{"caller deadline", context.DeadlineExceeded, true, "Clone repository web did not finish within caller deadline (ran 3s); stopped: signal: killed"},
		{"plain exit", nil, false, "signal: killed"},
		{"caller canceled", context.Canceled, false, "signal: killed"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := stopError(tc.cause, opts, 3*time.Second, base)
			if Stopped(got) != tc.stopped {
				t.Fatalf("Stopped = %v, want %v (%v)", Stopped(got), tc.stopped, got)
			}
			if !errors.Is(got, base) {
				t.Fatalf("stopError lost the original error: %v", got)
			}
			if got.Error() != tc.want {
				t.Fatalf("error = %q, want %q", got.Error(), tc.want)
			}
		})
	}
}

func TestFailureMessageAppendsLastLines(t *testing.T) {
	err := errors.New("exit status 128")
	if got, want := failureMessage("Build image", 2*time.Second, err, ""), "Build image failed (after 2s): exit status 128"; got != want {
		t.Fatalf("no tail = %q, want %q", got, want)
	}
	got := failureMessage("Build image", 2*time.Second, err, "a\nb\nc\nd")
	if want := "Build image failed (after 2s): exit status 128\nb\nc\nd"; got != want {
		t.Fatalf("with tail = %q, want %q", got, want)
	}
}
