package evolution

import (
	"encoding/json"
	"fmt"
	"strings"

	"agentflow/internal/domain"
	"agentflow/internal/locale"
)

// DefaultSemanticChecklist defines binary yes/no criteria for Layer 3 AI
// reference comparison (used only when Layer 2 passes and Layer 1 process
// scores are close).
var DefaultSemanticChecklist = []string{
	"The conclusion or deliverable is correct and complete.",
	"The output is clear, concise, and focused.",
	"The output follows the task constraints and introduces no incorrect assumptions.",
}

// BuildSemanticJudgePrompt constructs a low-variance binary-checklist pairwise
// comparison prompt. When swapped is true, New is presented as Option A and Old
// as Option B to neutralize LLM position bias.
func BuildSemanticJudgePrompt(_ locale.Language, oldOut, newOut string, swapped bool, checklist []string) (string, string) {
	if len(checklist) == 0 {
		checklist = DefaultSemanticChecklist
	}
	system := `Compare output quality objectively using the binary checklist. Report "tie" when the substance is equivalent. Use English for the criteria and summary. Return only JSON:
{"winner":"A|B|tie","checklist":[{"criterion":"...","aPass":true,"bPass":true}],"summary":"One-sentence conclusion"}`

	optA, optB := oldOut, newOut
	if swapped {
		optA, optB = newOut, oldOut
	}
	var sb strings.Builder
	sb.WriteString("Use the yes/no checklist to compare the substance of the outputs. Ignore differences in wording and length:\n")
	for i, c := range checklist {
		sb.WriteString(fmt.Sprintf("%d. %s\n", i+1, c))
	}
	sb.WriteString("\n--- Option A ---\n")
	sb.WriteString(domain.TrimEvoText(optA, 2400))
	sb.WriteString("\n\n--- Option B ---\n")
	sb.WriteString(domain.TrimEvoText(optB, 2400))
	sb.WriteString("\n")
	return system, sb.String()
}

// ParseSemanticJudgeResponse parses one round of Layer 3 pairwise comparison and
// maps A/B back to canonical "old" | "new" | "tie".
func ParseSemanticJudgeResponse(raw string, swapped bool) (winner string, items []domain.EvoSemanticCheckItem, ok bool) {
	body := extractJSONObject(raw)
	if body == "" {
		return "", nil, false
	}
	var parsed struct {
		Winner    string `json:"winner"`
		Checklist []struct {
			Criterion string `json:"criterion"`
			APass     bool   `json:"aPass"`
			BPass     bool   `json:"bPass"`
		} `json:"checklist"`
	}
	if err := json.Unmarshal([]byte(body), &parsed); err != nil {
		return "", nil, false
	}
	w := strings.ToUpper(strings.TrimSpace(parsed.Winner))
	switch w {
	case "A":
		if swapped {
			winner = "new"
		} else {
			winner = "old"
		}
	case "B":
		if swapped {
			winner = "old"
		} else {
			winner = "new"
		}
	case "TIE":
		winner = "tie"
	default:
		return "", nil, false
	}
	items = make([]domain.EvoSemanticCheckItem, 0, len(parsed.Checklist))
	for _, c := range parsed.Checklist {
		crit := strings.TrimSpace(c.Criterion)
		if crit == "" {
			continue
		}
		item := domain.EvoSemanticCheckItem{Criterion: crit}
		if swapped {
			item.NewPass = c.APass
			item.OldPass = c.BPass
		} else {
			item.OldPass = c.APass
			item.NewPass = c.BPass
		}
		items = append(items, item)
	}
	return winner, items, true
}

// CombineSemanticJudgeRounds merges round 1 (Old=A, New=B) and swapped round 2
// (New=A, Old=B). A directional winner is accepted ONLY when both rounds agree;
// any disagreement is marked inconsistent (position bias neutralized).
func CombineSemanticJudgeRounds(_ locale.Language, r1Winner, r2Winner string, r1Items, r2Items []domain.EvoSemanticCheckItem, model string) domain.EvoSemanticComparison {
	cmp := domain.EvoSemanticComparison{
		Model:        strings.TrimSpace(model),
		Round1Winner: r1Winner,
		Round2Winner: r2Winner,
	}
	if len(r1Items) > 0 {
		cmp.Checklist = r1Items
	} else if len(r2Items) > 0 {
		cmp.Checklist = r2Items
	}
	if r1Winner != "" && r1Winner == r2Winner {
		cmp.Consistent = true
		cmp.Winner = r1Winner
		switch r1Winner {
		case "new":
			cmp.Summary = "Both AI reviews preferred the candidate. This reference result does not affect the main score."
		case "old":
			cmp.Summary = "Both AI reviews preferred the baseline. This reference result does not affect the main score."
		default:
			cmp.Summary = "Both AI reviews found the outputs equivalent."
		}
		return cmp
	}
	cmp.Consistent = false
	cmp.Winner = "inconsistent"
	cmp.Summary = fmt.Sprintf("The AI reviews disagreed after swapping the outputs (round 1: %s, round 2: %s). The comparison was discarded.", r1Winner, r2Winner)
	return cmp
}
