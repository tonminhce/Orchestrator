package domain

import "strings"

const (
	SOPLaneProduct  = "product"
	SOPLaneFrontend = "frontend"
	SOPLaneBackend  = "backend"
	SOPLaneDesign   = "design"
	SOPLaneRepair   = "repair"
	SOPLaneOther    = "other"
)

// RequirementLaneOrder is the display order for a requirement's role chains.
var RequirementLaneOrder = []string{SOPLaneProduct, SOPLaneFrontend, SOPLaneBackend}

func NormalizeSOPLane(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case SOPLaneProduct, "prd", "\u4ea7\u54c1":
		return SOPLaneProduct
	case SOPLaneFrontend, "front", "\u524d\u7aef":
		return SOPLaneFrontend
	case SOPLaneBackend, "back", "\u540e\u7aef":
		return SOPLaneBackend
	case SOPLaneDesign, "uiux", "\u8bbe\u8ba1":
		return SOPLaneDesign
	case SOPLaneRepair, "fix", "issue", "bugfix", "\u4fee\u590d", "\u7f3a\u9677":
		return SOPLaneRepair
	case SOPLaneOther:
		return SOPLaneOther
	default:
		return SOPLaneOther
	}
}

func SOPLaneLabel(lane string) string {
	switch NormalizeSOPLane(lane) {
	case SOPLaneProduct:
		return "Product"
	case SOPLaneFrontend:
		return "Frontend"
	case SOPLaneBackend:
		return "Backend"
	case SOPLaneDesign:
		return "Design"
	case SOPLaneRepair:
		return "Fix"
	default:
		return "Other"
	}
}

// InferSOPLane prefers the explicit field, then ID / name / generic-source tags.
func InferSOPLane(wf WorkflowDefinition) string {
	if strings.TrimSpace(wf.SOPLane) != "" {
		return NormalizeSOPLane(wf.SOPLane)
	}
	parts := []string{wf.ID, wf.Name}
	parts = append(parts, wf.Tags...)
	hay := strings.ToLower(strings.Join(parts, " "))
	switch {
	case strings.Contains(hay, "generic-product") || strings.Contains(hay, "\u4ea7\u54c1\u4ea4\u4ed8") ||
		(strings.Contains(hay, "product") && (strings.Contains(hay, "delivery") || strings.Contains(hay, "prd"))):
		return SOPLaneProduct
	case strings.Contains(hay, "generic-frontend") || strings.Contains(hay, "\u524d\u7aef\u4ea4\u4ed8") ||
		(strings.Contains(hay, "frontend") && strings.Contains(hay, "delivery")):
		return SOPLaneFrontend
	case strings.Contains(hay, "generic-design") || strings.Contains(hay, "\u8bbe\u8ba1\u4ea4\u4ed8") ||
		(strings.Contains(hay, "design") && strings.Contains(hay, "delivery")) ||
		(strings.Contains(hay, "\u8bbe\u8ba1") && !strings.Contains(hay, "\u9700\u6c42\u5f00\u53d1")):
		return SOPLaneDesign
	case strings.Contains(hay, "generic-backend") || strings.Contains(hay, "\u540e\u7aef\u4ea4\u4ed8") ||
		strings.Contains(hay, "requirement-development") || strings.Contains(hay, "requirement development") ||
		strings.Contains(hay, "orqestra") || strings.Contains(hay, "loopforge") ||
		strings.Contains(hay, "\u9700\u6c42\u5f00\u53d1"):
		return SOPLaneBackend
	case strings.Contains(hay, "issue-fix") || strings.Contains(hay, "\u7f3a\u9677\u4fee\u590d") ||
		(strings.Contains(hay, "\u4fee\u590d") && !strings.Contains(hay, "\u4ea4\u4ed8")):
		return SOPLaneRepair
	}
	return SOPLaneOther
}

func IsRequirementWorkItem(issue Issue) bool {
	kind := strings.ToLower(strings.TrimSpace(issue.Kind))
	source := strings.ToLower(strings.TrimSpace(issue.Source))
	if source == "gongfeng" || kind == "issue" {
		return false
	}
	return kind == "requirement" || source == "tapd" || source == "local" || source == ""
}
