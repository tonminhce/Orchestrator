package repo

import "agentflow/internal/domain"

// GenericBackendDeliveryWorkflowID is the stable identifier of the platform
// backend delivery LOOP stored in generic_templates.
const GenericBackendDeliveryWorkflowID = "generic-backend-delivery"

// GenericDockerSandboxID is the platform docker sandbox the generic backend
// LOOP binds to. It is a catalog row (not part of the template blob), seeded
// by migrations/seed/001_public_catalog.sql.
const GenericDockerSandboxID = "generic-docker"

// Role identifiers used by the stored Orqestra backend template. Cloning a
// generic template copies these roles into the target project.
const (
	GenericAgentRequirement = "orqestra-requirement"
	GenericAgentDesign      = "orqestra-design"
	GenericAgentImplement   = "orqestra-implement"
	GenericAgentReview      = "orqestra-review"
	GenericAgentTest        = "orqestra-test"
	GenericAgentMR          = "orqestra-mr"
	GenericAgentSummary     = "orqestra-summary"
)

// Requirement keys a generic template may declare. Studio maps them onto live
// checks (personal credentials, project MCP installs) so users learn about the
// dependency before the first run.
const (
	RequirementGongfengGitToken = "gongfeng-git-token"
	RequirementGongfengMCP      = "gongfeng-mcp"
	RequirementTAPDMCP          = "tapd-mcp"
)

// Product and frontend harness templates share the same generic_templates
// table as the Orqestra backend LOOP.
const (
	GenericProductDeliveryWorkflowID  = "generic-product-delivery"
	GenericFrontendDeliveryWorkflowID = "generic-frontend-delivery"
)

const (
	GenericAgentProductPRD        = "product-prd"
	GenericAgentProductDemo       = "product-demo"
	GenericAgentProductHandoff    = "product-handoff"
	GenericAgentProductAcceptance = "product-acceptance"
	GenericAgentProductTAPD       = "product-tapd"
	GenericAgentProductSummary    = "product-summary"

	GenericAgentFrontendShape   = "frontend-shape"
	GenericAgentFrontendDesign  = "frontend-design"
	GenericAgentFrontendBuild   = "frontend-build"
	GenericAgentFrontendReview  = "frontend-review"
	GenericAgentFrontendVerify  = "frontend-verify"
	GenericAgentFrontendMR      = "frontend-mr"
	GenericAgentFrontendArchive = "frontend-archive"
)

// Template-owned rule ids. These are cloned into the adopting project and
// referenced by the template roles.
const (
	GenericRuleCore           = "orqestra-core"
	GenericRuleBackendProfile = "orqestra-backend-profile"
)

// Template-owned skill ids, one per Orqestra stage capability.
const (
	GenericSkillClarifyRequirements = "orqestra-clarify-requirements"
	GenericSkillBrainstorming       = "orqestra-brainstorming"
	GenericSkillTechDesign          = "orqestra-tech-design"
	GenericSkillWritingPlans        = "orqestra-writing-plans"
	GenericSkillKnowledgeDistill    = "orqestra-knowledge-distillation"
)

// GenericTemplate bundles a project-independent LOOP with the roles it needs.
// Rows live in generic_templates; the engine resolves them through the same
// Workflow/Agent catalog lookups as a custom LOOP. The Generic flag on the
// workflow payload is only a marker for listing and clone/edit policy.
type GenericTemplate struct {
	Workflow domain.WorkflowDefinition
	Agents   []domain.AgentDefinition
	Rules    []domain.RuleDefinition
	Skills   []domain.SkillDefinition
	// VerdictGateSeedVersion is retained so stored blobs keep decoding.
	VerdictGateSeedVersion int
	// PlaybookSeedVersion is retained so stored blobs keep decoding.
	PlaybookSeedVersion int
}
