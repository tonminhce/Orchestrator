package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"agentflow/internal/domain"
)

const workspacePreviewServiceToolName = "workbench_preview_service"

var workspacePreviewServiceTool = agentToolDescriptor{
	Name:        workspacePreviewServiceToolName,
	Kind:        "workspace",
	Description: "Manage dev services that run across turns inside a Docker workspace. Use start with a foreground command to launch frontend and backend separately; an already-running service with the same name is reused. Use status to check process state and stop to stop it. To restart or change commands, stop then start. Verify the port is reachable with the browser tool before sending the localhost URL to the user.",
	InputSchema: json.RawMessage(`{"type":"object","properties":{"operation":{"type":"string","enum":["start","status","stop"]},"name":{"type":"string","pattern":"^[a-z0-9][a-z0-9-]{0,63}$"},"command":{"type":"string","description":"Used only with start. Foreground launch command relative to the workspace root, e.g. cd frontend && npm run dev"}},"required":["operation","name"],"additionalProperties":false}`),
}

func (h *agentToolGateway) callWorkspacePreviewService(ctx context.Context, s *AgentToolSession, run domain.Run, args map[string]any) (string, error) {
	if s.RuntimeMode != domain.AssistantModeWorkspace || !h.nativeToolTurnActive(ctx, s) {
		return "", errAgentToolForbidden
	}
	if !run.IsWorkspace() && !sopStopped(run) {
		return "", errors.New("LOOP is still running; pause it before taking over the workspace")
	}
	for key, value := range args {
		if key != "operation" && key != "name" && key != "command" {
			return "", errors.New("preview service only accepts operation, name, and command")
		}
		if _, ok := value.(string); !ok {
			return "", fmt.Errorf("preview service argument %s must be a string", key)
		}
	}
	var req domain.WorkspacePreviewServiceRequest
	req.Operation, _ = args["operation"].(string)
	req.Name, _ = args["name"].(string)
	req.Command, _ = args["command"].(string)
	if err := req.Validate(); err != nil {
		return "", err
	}
	if req.Operation == "start" {
		input, _ := json.Marshal(req)
		if label, external := nativeExternalWrite(input); external {
			return "", fmt.Errorf("preview tool is only for starting dev services; for %s use a workspace native command that supports approval", label)
		}
	}
	state, err := h.engine.WorkspacePreviewService(ctx, run, req)
	if err != nil {
		return "", errors.New(redactAgentToolResult(err.Error(), s.User))
	}
	raw, err := json.Marshal(state)
	return string(raw), err
}
