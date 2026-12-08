package domain

import (
	"fmt"
	"strings"
)

// StripPreviewBuild removes the synthetic preview node so the LOOP
// catalog never persists an engine-injected step.
func StripPreviewBuild(wf WorkflowDefinition) WorkflowDefinition {
	nodes := make([]WorkflowNode, 0, len(wf.Nodes))
	for _, node := range wf.Nodes {
		if IsPreviewBuildNode(node.ID) {
			continue
		}
		nodes = append(nodes, node)
	}
	edges := make([]WorkflowEdge, 0, len(wf.Edges))
	for _, edge := range wf.Edges {
		if IsPreviewBuildNode(edge.Source) || IsPreviewBuildNode(edge.Target) {
			continue
		}
		edges = append(edges, edge)
	}
	wf.Nodes = nodes
	wf.Edges = edges
	return wf
}

// AttachPreviewBuild guarantees the preview build node exists when the
// contract is enabled. A user-placed node keeps its own position and edges
// (the canvas allows inserting the build anywhere in the flow); only when the
// node is missing is it appended after every current success sink.
func AttachPreviewBuild(wf WorkflowDefinition) (WorkflowDefinition, error) {
	if wf.Preview != nil {
		preview := *wf.Preview
		wf.Preview = &preview
	}
	if err := wf.Preview.Validate(); err != nil {
		return wf, err
	}
	if !wf.Preview.Static() {
		return StripPreviewBuild(wf), nil
	}
	for i, node := range wf.Nodes {
		if IsPreviewBuildNode(node.ID) {
			// Older catalog definitions may already contain the preview node.
			// Preserve branch-aware joins and refresh the executor owned by the preview contract.
			wf.Nodes = append([]WorkflowNode(nil), wf.Nodes...)
			if wf.Nodes[i].JoinRule == "" {
				wf.Nodes[i].JoinRule = "none_failed_min_one_success"
			}
			if wf.Nodes[i].ExecutorID != wf.Preview.SelectedExecutorID() {
				wf.Nodes[i].ExecutorID = wf.Preview.SelectedExecutorID()
			}

			return wf, nil
		}
	}
	node := PreviewBuildNode(wf)
	sinks := previewSuccessSinks(wf)
	wf.Nodes = append(wf.Nodes, node)
	for i, source := range sinks {
		wf.Edges = append(wf.Edges, WorkflowEdge{
			ID:     fmt.Sprintf("%s-%d", PreviewBuildEdgeID, i+1),
			Source: source,
			Target: node.ID,
			When:   "success",
		})
	}
	return wf, nil
}

func PreviewBuildNode(wf WorkflowDefinition) WorkflowNode {
	contract := wf.Preview
	x, y := previewBuildPosition(wf.Nodes)
	return WorkflowNode{
		ID:              PreviewBuildNodeID,
		Name:            "Build static site",
		Type:            "agent",
		AgentID:         PreviewBuildAgentID,
		ExecutorID:      contract.SelectedExecutorID(),
		ExecutionScope:  ExecutionScopeRun,
		JoinRule:        "none_failed_min_one_success",
		ArtifactOutputs: []ArtifactContract{PreviewBuildArtifact(contract)},
		OnFailure:       "fail",
		RetryStrategy:   "targeted_fix",
		CarryOver:       []string{"last_error"},
		MaxAttempts:     2,
		MaxReworks:      1,
		Position:        Position{X: x, Y: y},
	}
}

func PreviewBuildAgent(contract *PreviewContract) AgentDefinition {
	executorID := contract.SelectedExecutorID()
	model := ""
	if executorID != "" {
		model = contract.ModelOrDefault()
	}
	return AgentDefinition{
		ID:              PreviewBuildAgentID,
		Name:            "Build static site",
		Description:     "System step: build a self-contained static site and archive it as a preview.",
		ExecutorID:      executorID,
		Model:           model,
		Prompt:          PreviewBuildPrompt(contract),
		ArtifactOutputs: []ArtifactContract{PreviewBuildArtifact(contract)},
		Loop: AgentLoopPolicy{
			Enabled:       true,
			MaxIterations: 2,
			ExitCondition: "all_gates_pass",
			OnExhausted:   "fail",
		},
	}
}

func PreviewBuildArtifact(contract *PreviewContract) ArtifactContract {
	return ArtifactContract{
		Name:     "frontend-preview",
		Path:     contract.EntryRel(),
		Required: true,
	}
}

func PreviewBuildPrompt(contract *PreviewContract) string {
	source := contract.SourceOrDist()
	index := contract.Index()
	entry := contract.EntryRel()
	return "Build the frontend application in the current workspace into a self-contained static site so users never have to write a build script manually.\n\n" +
		"This is the build step automatically appended by AgentFlow when Frontend Preview is enabled on the LOOP. The workspace may contain one or more repository subdirectories where upstream nodes have finished implementation and testing. After the build finishes, the platform archives the static directory and deletes the workspace.\n\n" +
		"### Steps\n\n" +
		"1. Identify the frontend project (package.json, vite, webpack, rspack, Next static export, etc.).\n" +
		"2. If there is no frontend project in the workspace (no Vite/webpack/Next config, no package.json with frontend dependencies, and no index.html), do not start a new project or hand-write a preview page, and do not create `" + source + "/" + index + "`; state the reason and finish.\n" +
		"3. Install dependencies and run a production build; do not start a dev server.\n" +
		"4. The production build must use relative asset roots: set `base: './'` for Vite and `publicPath: 'auto'` or `'./'` for webpack/rspack; never use `base: '/'` or hardcode root-relative asset paths.\n" +
		"5. Do not depend on a dev server; when opening the preview, the user can configure a backend URL and the gateway intercepts fetch/XHR requests and forwards them there, so do not write a separate absolute API base just for preview.\n" +
		"6. Place the final browsable static files in `" + source + "/` at the workspace root with `" + index + "` as the entry file; if build outputs land inside a repository subdirectory, copy or sync them to `" + source + "/` at the workspace root.\n" +
		"7. Do not modify git remotes or commit unrelated files; if the build fails, fix only the failing items based on the logs and retry.\n\n" +
		"### Completion criteria\n\n" +
		"- The static entry `" + entry + "` must exist and open directly, with referenced JS/CSS/assets in the same directory tree.\n" +
		"- Entry and chunk asset paths must be relative (`./assets/...`) and must not depend on site-root `/assets/`.\n" +
		"- Do not leave behind a dev server that requires `npm run dev` to access.\n\n" +
		"### Forbidden\n\n" +
		"- Use only the existing repositories; do not start unrelated projects.\n" +
		"- Do not fabricate a static site in a non-frontend repository to satisfy the artifact contract.\n" +
		"- Do not copy source code, node_modules, or .git into " + source + ".\n"
}

func previewSuccessSinks(wf WorkflowDefinition) []string {
	outgoing := map[string]bool{}
	for _, edge := range wf.Edges {
		if strings.TrimSpace(edge.When) != "" && !strings.EqualFold(edge.When, "success") {
			continue
		}
		outgoing[edge.Source] = true
	}
	sinks := make([]string, 0, len(wf.Nodes))
	for _, node := range wf.Nodes {
		if outgoing[node.ID] {
			continue
		}
		sinks = append(sinks, node.ID)
	}
	return sinks
}

func previewBuildPosition(nodes []WorkflowNode) (float64, float64) {
	if len(nodes) == 0 {
		return 110, 120
	}
	maxX, maxY := nodes[0].Position.X, nodes[0].Position.Y
	for _, node := range nodes[1:] {
		if node.Position.X > maxX {
			maxX = node.Position.X
		}
		if node.Position.Y > maxY {
			maxY = node.Position.Y
		}
	}
	return maxX + 280, maxY
}
