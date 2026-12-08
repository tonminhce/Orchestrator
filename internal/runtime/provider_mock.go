package runtime

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"agentflow/internal/domain"
)

type mockProvider struct{ baseProvider }

func (mockProvider) Kind() string { return "mock" }

func (mockProvider) Protocol(ex domain.ExecutorDefinition, sink EventSink) *protocolAdapter {
	return makeProtocolAdapter(ex, sink, protocolGeneric, "generic-json-v1")
}

func (mockProvider) RunBuiltin(ctx context.Context, agent domain.AgentDefinition, prompt string, sink EventSink) (string, bool, error) {
	sessionID := "mock-" + agent.ID
	for _, msg := range []string{"Reading Agent definition and skills", "Analyzing task and constraints", "Generating result and submitting verification"} {
		select {
		case <-ctx.Done():
			return "", true, ctx.Err()
		case <-time.After(240 * time.Millisecond):
		}
		if sink != nil {
			sink(domain.TelemetryEvent{Category: "lifecycle", Name: "agent.progress", Phase: "progress", Provider: "mock", SessionID: sessionID, Message: msg})
		}
	}
	if strings.Contains(prompt, "# Notification content") {
		content, _ := json.Marshal(domain.AINotificationContent{Title: "Local simulated notification", Summary: "Simulated node executed without calling a live model.", Body: "This is a local simulated execution result for verifying message structure, manual confirmation, and Bot notification integration. Refer to the platform for actual task status.", Simulated: true})
		return agent.Name + " completed simulated execution.\n\n```notification\n" + string(content) + "\n```", true, nil
	}
	return fmt.Sprintf("%s completed task: %s", agent.Name, prompt), true, nil
}
