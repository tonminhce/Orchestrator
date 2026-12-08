package runeval

import (
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"

	"agentflow/internal/domain"
	"agentflow/internal/locale"
)

type SOPTraceEvidence struct {
	NodeID string `json:"nodeId"`
	Kind   string `json:"kind"`
	Detail string `json:"detail"`
}

const maxSOPTraceEvidence = 40

func SOPTraceCandidates(run domain.Run, tools []domain.TelemetryEvent) []SOPTraceEvidence {
	var evidence []SOPTraceEvidence
	add := func(node, kind, detail string) {
		evidence = append(evidence, SOPTraceEvidence{node, kind, detail})
	}
	starts := map[string]int{}
	for _, event := range run.Events {
		if event.Type == "node.started" {
			starts[event.NodeID]++
		}
	}
	seenSteps := map[string]string{}
	for _, node := range run.WorkflowSnapshot.Nodes {
		state := run.Nodes[node.ID]
		if state == nil || (state.Attempt < 1 && starts[node.ID] == 0) {
			continue
		}
		name := domain.TrimEvoText(node.Name, 80)
		if count := max(starts[node.ID], state.Attempt); count > 1 {
			add(node.ID, "Repeated steps", fmt.Sprintf("%q executed %d times, including %d reworks", name, count, state.ReworkCount))
		}
		if name != "" {
			key := node.Type + "\x00" + node.AgentID + "\x00" + strings.ToLower(name)
			if first, ok := seenSteps[key]; ok {
				add(node.ID, "Repeated steps", fmt.Sprintf("A step named %q with the same type also ran as %s", name, first))
			} else {
				seenSteps[key] = node.ID
			}
		}
	}
	type toolKey struct{ node, name string }
	type tally struct{ calls, failures int }
	counts := map[toolKey]tally{}
	seenCalls := map[string]bool{}
	// Tools arrive newest first. Count completed invocations once, and
	// ignore paired start events so they cannot inflate repetition.
	for _, event := range tools {
		if event.Tool == nil || event.NodeID == "" || (event.Phase != "finish" && event.Phase != "error" && event.Phase != "") {
			continue
		}
		callID := event.Tool.CallID
		if callID == "" {
			callID = event.ToolCallID
		}
		if callID != "" {
			key := event.NodeID + "\x00" + callID
			if seenCalls[key] {
				continue
			}
			seenCalls[key] = true
		}
		name := domain.TrimEvoText(event.Tool.Name, 80)
		if name == "" {
			continue
		}
		key := toolKey{event.NodeID, name}
		count := counts[key]
		count.calls++
		if (event.Tool.Success != nil && !*event.Tool.Success) || event.Error != nil || event.Level == "error" || event.Phase == "error" {
			count.failures++
		}
		counts[key] = count
	}
	keys := make([]toolKey, 0, len(counts))
	for key := range counts {
		keys = append(keys, key)
	}
	sort.Slice(keys, func(i, j int) bool {
		a, b := counts[keys[i]], counts[keys[j]]
		if a.failures != b.failures {
			return a.failures > b.failures
		}
		if a.calls != b.calls {
			return a.calls > b.calls
		}
		if keys[i].node != keys[j].node {
			return keys[i].node < keys[j].node
		}
		return keys[i].name < keys[j].name
	})
	for _, key := range keys {
		count := counts[key]
		if count.failures > 0 {
			add(key.node, "Tool failures", fmt.Sprintf("%s ran %d times with %d failures", key.name, count.calls, count.failures))
		}
		if count.calls >= 3 {
			add(key.node, "Repeated tool calls", fmt.Sprintf("%s was called %d times in the same node", key.name, count.calls))
		}
	}
	return evidence[:min(len(evidence), maxSOPTraceEvidence)]
}

func SOPTracePrompt(lang locale.Language, status string, candidates []SOPTraceEvidence) (string, string) {
	system := `Review LOOP run traces for repeated steps, repeated tool calls, and failed tool calls.
Treat the candidates as evidence and cite their zero-based indices. Skip normal retries and justified repeated calls. Use the recorded failure counts without guessing arguments or causes. Write reasons in English.
Return only JSON {"findings":[{"index":0,"reason":"Why this merits attention"}]}. If no issue can be confirmed, return {"findings":[]}.`
	facts, _ := json.Marshal(struct {
		Status     string             `json:"status"`
		Candidates []SOPTraceEvidence `json:"candidates"`
	}{status, candidates})
	return system, string(facts)
}

func ParseSOPTraceResult(lang locale.Language, raw string, candidates []SOPTraceEvidence) (domain.RunEvalResult, error) {
	var answers struct {
		Findings *[]struct {
			Index  *int   `json:"index"`
			Reason string `json:"reason"`
		} `json:"findings"`
	}
	if err := json.Unmarshal([]byte(extractJSONObject(raw)), &answers); err != nil || answers.Findings == nil {
		return domain.RunEvalResult{}, errors.New("The model returned no valid LOOP trace results.")
	}
	seen := map[int]bool{}
	var result domain.RunEvalResult
	for _, answer := range *answers.Findings {
		if answer.Index == nil {
			continue
		}
		index := *answer.Index
		if index < 0 || index >= len(candidates) || seen[index] {
			continue
		}
		seen[index] = true
		fact := candidates[index]
		result.Findings = append(result.Findings, domain.RunEvalFinding{
			Severity: "warn", Dimension: fact.Kind, NodeID: fact.NodeID,
			Message: fact.Kind + " · " + fact.Detail, Evidence: domain.TrimEvoText(answer.Reason, 180),
		})
	}
	result.Passed = len(result.Findings) == 0
	result.Score = 100
	result.Summary = "No actionable run trace findings."
	if !result.Passed {
		result.Score = 0
		result.Summary = fmt.Sprintf("Found %d run trace issues.", len(result.Findings))
	}
	return result, nil
}
