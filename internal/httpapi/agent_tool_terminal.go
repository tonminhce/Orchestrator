package httpapi

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"sort"
	"strings"
	"unicode/utf8"

	"agentflow/internal/domain"
	"agentflow/internal/locale"
)

const (
	agentToolMaxQuestions   = 12
	agentToolMaxOptions     = 10
	agentToolMaxQuestionLen = 500
	agentToolMaxOptionLen   = 200
	agentToolMaxSummaryLen  = 4000
	agentToolMaxMessageLen  = 20000
	agentToolMaxPayload     = 256 << 10
	agentToolMaxDrafts      = assistantMaxBatch
)

const (
	submitClarificationTool      = "submit_clarification"
	submitAssistantReplyTool     = "submit_assistant_reply"
	submitNotificationReportTool = "submit_notification_report"
)

func terminalToolDescriptors(mode AgentToolMode, exec assistantExecMode) []agentToolDescriptor {
	switch mode {
	case AgentToolReport:
		schema, _ := json.Marshal(map[string]any{"type": "object", "additionalProperties": false, "required": []string{"body"}, "properties": map[string]any{
			"title": map[string]any{"type": "string", "maxLength": 200}, "summary": map[string]any{"type": "string", "maxLength": 4000}, "body": map[string]any{"type": "string", "minLength": 1, "maxLength": 20000},
		}})
		return []agentToolDescriptor{{Name: submitNotificationReportTool, Description: "Submit the overall outcome report for this LOOP. body is required and supports Markdown; summarize only the materials provided. If validation fails, fix the arguments and resubmit. The turn ends upon success.", InputSchema: schema, Kind: "terminal", Terminal: true, UpstreamName: submitNotificationReportTool}}
	case AgentToolClarify:
		schema, _ := json.Marshal(submitClarificationSchema())
		return []agentToolDescriptor{{
			Name:         submitClarificationTool,
			Description:  "Call this tool to submit the clarification conclusion for this round. Provide summary when ready=true; otherwise you must provide specific questions instead of only describing gaps in summary. Provide at least two distinct options for choice questions; set freeText=true and options=[] when the user needs to enter paths, quantities, etc. If validation fails, fix the arguments and call again. The round ends only after a successful submission.",
			InputSchema:  schema,
			Kind:         "terminal",
			Terminal:     true,
			UpstreamName: submitClarificationTool,
		}}
	case AgentToolAssistant:
		schema, _ := json.Marshal(submitAssistantReplySchema(exec))
		return []agentToolDescriptor{{
			Name:         submitAssistantReplyTool,
			Description:  submitAssistantReplyDescription(exec),
			InputSchema:  schema,
			Kind:         "terminal",
			Terminal:     true,
			UpstreamName: submitAssistantReplyTool,
		}}
	default:
		return nil
	}
}

// submitAssistantReplyDescription describes how drafts are used based on the
// session execution mode: confirm always uses drafts; assisted uses AI final
// review without drafts; auto never uses drafts. The tool description is a key
// signal for the model to choose direct writes vs. submitting drafts and must
// match the gateway's write-interception policy.
func submitAssistantReplyDescription(exec assistantExecMode) string {
	switch {
	case exec.ReviewWrites:
		return "This tool is only for submitting write drafts pending confirmation and ends the round immediately upon success. Currently in Assist approve mode: platform write tools are called directly and allowed or rejected by an independent AI reviewer without manual approval. Do not call this tool; after completing operations or receiving a rejection, summarize the results or explain the reason directly in natural language."
	case exec.AutoWrite && !exec.ConfirmDangerous:
		return "This tool is only for submitting write drafts pending confirmation and ends the round immediately upon success. Currently in Full access mode: platform write tools are authorized for direct execution. After completing all operations, summarize the actual results in natural language. Do not call this tool; empty drafts or progress placeholder replies are not accepted."
	case exec.AutoWrite && exec.ConfirmDangerous:
		return "Use this tool only to submit write drafts pending confirmation; the round ends immediately upon success. Save-type platform write tools take effect directly; only dangerous writes intercepted by the platform (delete/publish/dispatch/start) go into drafts (at most 1 per round, with complete parameters; for deletions, inspect references first and include the target id) for user confirmation. Use message to summarize actual results and pending operations. Empty drafts or progress placeholders are not accepted; otherwise reply in natural language and continue fulfilling the user request."
	default:
		return "Use this tool only to submit write drafts pending confirmation; the round ends immediately upon success. When platform writes are needed, put operations into drafts (at most 1 draft per round; inspect references with read-only tools before submitting deletions), which execute only after user confirmation. Use message to describe actual query results and pending operations. Empty drafts or progress placeholders are not accepted; use natural language for ordinary Q&A and read-only queries. Before submitting a draft, call workbench_tool_schema to inspect the exact parameters and provide the body/path/query wrapper."
	}
}

func submitClarificationSchema() map[string]any {
	return map[string]any{
		"type":                 "object",
		"additionalProperties": false,
		"required":             []string{"summary", "questions", "ready"},
		"properties": map[string]any{
			"summary": map[string]any{"type": "string", "description": "Short summary for the user"},
			"questions": map[string]any{
				"type":     "array",
				"maxItems": agentToolMaxQuestions,
				"items": map[string]any{
					"type":                 "object",
					"additionalProperties": false,
					"required":             []string{"id", "question", "options", "multiSelect"},
					"properties": map[string]any{
						"id":          map[string]any{"type": "string", "minLength": 1},
						"question":    map[string]any{"type": "string", "minLength": 1},
						"options":     map[string]any{"type": "array", "items": map[string]any{"type": "string", "minLength": 1}, "maxItems": agentToolMaxOptions},
						"multiSelect": map[string]any{"type": "boolean"},
						"freeText":    map[string]any{"type": "boolean", "description": "Set true with options=[] for a free-text question. A choice question requires at least two distinct options."},
					},
				},
			},
			"ready": map[string]any{"type": "boolean", "description": "Set true when the requirement is ready to start and record the agreed scope in summary."},
		},
	}
}

// submitAssistantReplySchema offers LOOP proposals only where the user
// answers them: full access starts a LOOP without asking.
func submitAssistantReplySchema(exec assistantExecMode) map[string]any {
	names := assistantWriteToolNameList()
	toolSchema := map[string]any{"type": "string", "description": "Required write tool name, such as issues_save or issues_dispatch, without the mcp__ prefix."}
	if len(names) > 0 {
		seen := make(map[string]struct{}, len(names)+1)
		ordered := make([]string, 0, len(names)+1)
		for _, name := range names {
			if _, ok := seen[name]; ok {
				continue
			}
			seen[name] = struct{}{}
			ordered = append(ordered, name)
		}
		if _, ok := seen["assistant_tasks_save"]; !ok {
			ordered = append(ordered, "assistant_tasks_save")
		}
		sort.Strings(ordered)
		enum := make([]any, len(ordered))
		for i, name := range ordered {
			enum[i] = name
		}
		toolSchema["enum"] = enum
	}
	draft := map[string]any{
		"tool":  toolSchema,
		"path":  map[string]any{"type": "object"},
		"query": map[string]any{"type": "object"},
		"body":  map[string]any{},
	}
	if !exec.AutoWrite {
		draft["proposal"] = assistantProposalSchema()
	}
	return map[string]any{
		"type":                 "object",
		"additionalProperties": false,
		"required":             []string{"message", "drafts"},
		"properties": map[string]any{
			"message": map[string]any{"type": "string", "description": "Markdown text shown to the user"},
			"drafts": map[string]any{
				"type":     "array",
				"minItems": 1,
				"maxItems": agentToolMaxDrafts,
				"items": map[string]any{
					"type":                 "object",
					"additionalProperties": false,
					"required":             []string{"tool"},
					"properties":           draft,
				},
			},
		},
	}
}

func assistantWriteToolNameList() []string {
	names := make([]string, 0, len(assistantWriteOperations))
	for name := range assistantWriteOperations {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

func parseSubmitClarificationArgs(lang locale.Language, raw json.RawMessage) (clarifyModelResult, error) {
	if err := rejectOversizedAgentToolPayload(raw); err != nil {
		return clarifyModelResult{}, err
	}
	if jsonHasKey(raw, "mcpCalls") {
		return clarifyModelResult{}, fmt.Errorf("%s", "submit_clarification does not accept mcpCalls.")
	}
	var payload struct {
		Summary   string                         `json:"summary"`
		Questions []domain.ClarificationQuestion `json:"questions"`
		Ready     bool                           `json:"ready"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil {
		return clarifyModelResult{}, fmt.Errorf("Invalid submit_clarification arguments: %w", err)
	}
	result := clarifyModelResult{
		Summary:   strings.TrimSpace(payload.Summary),
		Questions: sanitizeClarificationQuestions(payload.Questions),
		Ready:     payload.Ready,
	}
	if utf8.RuneCountInString(result.Summary) > agentToolMaxSummaryLen {
		result.Summary = string([]rune(result.Summary)[:agentToolMaxSummaryLen])
	}
	if err := validateSubmitClarification(lang, result); err != nil {
		return clarifyModelResult{}, err
	}
	rawMap := map[string]any{
		"summary":   result.Summary,
		"questions": result.Questions,
		"ready":     result.Ready,
	}
	result.raw = rawMap
	return result, nil
}

func validateSubmitClarification(lang locale.Language, result clarifyModelResult) error {
	if strings.TrimSpace(result.Summary) != "" {
		if result.Ready {
			return nil
		}
	} else if result.Ready {
		return fmt.Errorf("%s", "A ready result requires summary.")
	}
	if len(result.Questions) == 0 {
		return fmt.Errorf("%s", "With ready=false, include at least one specific question. Add the questions and options and call submit_clarification again. For open answers, use freeText=true and options=[].")
	}
	seen := map[string]bool{}
	for _, q := range result.Questions {
		id := strings.TrimSpace(q.ID)
		if id == "" {
			return fmt.Errorf("%s", "A question is missing its id.")
		}
		if seen[id] {
			return fmt.Errorf("Duplicate question id: %s", id)
		}
		seen[id] = true
		if strings.TrimSpace(q.Question) == "" {
			return fmt.Errorf("%s", "Question text is empty.")
		}
		if utf8.RuneCountInString(q.Question) > agentToolMaxQuestionLen {
			return fmt.Errorf("%s", "A question is too long.")
		}
		if len(q.Options) > agentToolMaxOptions {
			return fmt.Errorf("%s", "A question contains too many options.")
		}
		if q.FreeText {
			if len(q.Options) != 0 || q.MultiSelect {
				return fmt.Errorf("Question %s: with freeText=true, use options=[] and multiSelect=false.", id)
			}
		} else {
			options := map[string]bool{}
			for _, option := range q.Options {
				if option = strings.TrimSpace(option); option != "" {
					options[option] = true
				}
			}
			if len(options) < 2 {
				return fmt.Errorf("Question %s: provide at least two distinct options and call submit_clarification again. For an open answer, use freeText=true and options=[].", id)
			}
		}
	}
	if len(result.Questions) > agentToolMaxQuestions {
		return fmt.Errorf("The result exceeds %d questions.", agentToolMaxQuestions)
	}
	return nil
}

func sanitizeClarificationQuestions(in []domain.ClarificationQuestion) []domain.ClarificationQuestion {
	out := make([]domain.ClarificationQuestion, 0, len(in))
	for _, q := range in {
		q.ID = strings.TrimSpace(q.ID)
		q.Question = strings.TrimSpace(q.Question)
		opts := make([]string, 0, len(q.Options))
		for _, opt := range q.Options {
			opt = strings.TrimSpace(opt)
			if opt == "" {
				continue
			}
			if utf8.RuneCountInString(opt) > agentToolMaxOptionLen {
				opt = string([]rune(opt)[:agentToolMaxOptionLen])
			}
			opts = append(opts, opt)
		}
		q.Options = opts
		if q.ID == "" && q.Question == "" && len(q.Options) == 0 {
			continue
		}
		out = append(out, q)
	}
	return out
}

func parseSubmitAssistantReplyArgs(raw json.RawMessage, projectID string) (assistantReply, error) {
	if err := rejectOversizedAgentToolPayload(raw); err != nil {
		return assistantReply{}, err
	}
	var payload assistantReply
	if err := json.Unmarshal(raw, &payload); err != nil {
		return assistantReply{}, fmt.Errorf("invalid submit_assistant_reply arguments: %w", err)
	}
	if jsonHasKey(raw, "lookups") || jsonHasKey(raw, "mcpCalls") {
		return assistantReply{}, fmt.Errorf("submit_assistant_reply does not accept lookups or mcpCalls")
	}
	payload.Message = strings.TrimSpace(payload.Message)
	if payload.Message == "" {
		return assistantReply{}, fmt.Errorf("message cannot be empty")
	}
	if utf8.RuneCountInString(payload.Message) > agentToolMaxMessageLen {
		payload.Message = string([]rune(payload.Message)[:agentToolMaxMessageLen])
	}
	if payload.Drafts == nil {
		payload.Drafts = []assistantDraft{}
	}
	if err := validateAssistantBatch(payload); err != nil {
		return assistantReply{}, err
	}
	for i := range payload.Drafts {
		if err := validateAssistantDraft(&payload.Drafts[i], projectID); err != nil {
			return assistantReply{}, err
		}
	}
	return payload, nil
}

func jsonHasKey(raw json.RawMessage, key string) bool {
	var obj map[string]json.RawMessage
	if json.Unmarshal(raw, &obj) != nil {
		return false
	}
	_, ok := obj[key]
	return ok
}

func rejectOversizedAgentToolPayload(raw json.RawMessage) error {
	if len(raw) > agentToolMaxPayload {
		return fmt.Errorf("tool arguments are too large")
	}
	return nil
}

func parseSubmitNotificationReportArgs(raw json.RawMessage) (domain.AINotificationContent, error) {
	var report domain.AINotificationContent
	if err := rejectOversizedAgentToolPayload(raw); err != nil {
		return report, err
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&report); err != nil {
		return report, fmt.Errorf("invalid report arguments")
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		return report, fmt.Errorf("report arguments must be a single JSON object")
	}
	report.Title = strings.TrimSpace(report.Title)
	report.Summary = strings.TrimSpace(report.Summary)
	report.Body = strings.TrimSpace(report.Body)
	if report.Body == "" {
		return report, fmt.Errorf("body cannot be empty; provide the full report and resubmit")
	}
	if utf8.RuneCountInString(report.Title) > 200 || utf8.RuneCountInString(report.Summary) > 4000 || utf8.RuneCountInString(report.Body) > 20000 {
		return report, fmt.Errorf("report exceeds length limits: title 200, summary 4000, body 20000 characters")
	}
	return report, nil
}
