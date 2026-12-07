package repo

import (
	"errors"

	"agentflow/internal/domain"
)

var ErrAssistantDefaultExecutorUnavailable = errors.New("Select a configured executor")

func firstAssistantExecutor(user domain.User) string {
	for _, executor := range append([]string{"codex", "claude-code", "codebuddy"}, domain.AgentCLIExecutorKinds...) {
		if user.HasExecutorCredential(executor) {
			return executor
		}
	}
	return ""
}
