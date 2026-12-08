package runtime

import (
	"context"
	"errors"
	"fmt"
)

type privilegedSandboxSettingKey struct{}
type privilegedSandboxSettingLookup func(context.Context) (bool, error)

// WithPrivilegedSandboxSetting carries the execution machine's trusted policy
// lookup through sandbox preparation.
func WithPrivilegedSandboxSetting(ctx context.Context, lookup func(context.Context) (bool, error)) context.Context {
	return context.WithValue(ctx, privilegedSandboxSettingKey{}, privilegedSandboxSettingLookup(lookup))
}

func checkPrivilegedSandbox(ctx context.Context, lookup privilegedSandboxSettingLookup) error {
	if lookup != nil {
		allowed, err := lookup(ctx)
		if err != nil {
			return fmt.Errorf("failed to read privileged Docker sandbox setting for execution machine: %w", err)
		}
		if allowed {
			return nil
		}
	}
	return errors.New("privileged Docker sandbox is disabled for this execution machine; enable it in Settings -> Execution machines")
}
