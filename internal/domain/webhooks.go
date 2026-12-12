package domain

import "time"

const (
	AutonomyShip = "ship"
	AutonomyShow = "show"
	AutonomyAsk  = "ask"
)

// NormalizeAutonomyMode returns a valid Ship/Show/Ask policy tier.
func NormalizeAutonomyMode(raw string) string {
	switch raw {
	case AutonomyShip, AutonomyShow, AutonomyAsk:
		return raw
	default:
		return AutonomyShow
	}
}

// GitLabWebhookConfig configures inbound self-hosted GitLab webhooks for one
// project. The shared secret token is hashed at rest and never returned.
type GitLabWebhookConfig struct {
	ProjectID                string    `json:"projectId"`
	Enabled                  bool      `json:"enabled"`
	SecretConfigured         bool      `json:"secretConfigured"`
	AutoReworkOnMention      bool      `json:"autoReworkOnMention"`
	AutoRepairOnPipelineFail bool      `json:"autoRepairOnPipelineFail"`
	MaxPipelineRepairs       int       `json:"maxPipelineRepairs"`
	AutoIntakeLabel          string    `json:"autoIntakeLabel"`
	DefaultWorkflowID        string    `json:"defaultWorkflowId,omitempty"`
	AutonomyMode             string    `json:"autonomyMode"`
	WebhookPath              string    `json:"webhookPath"`
	UpdatedAt                time.Time `json:"updatedAt,omitempty"`
}

// GitLabWebhookDelivery records one inbound GitLab webhook delivery and its
// processing outcome, enforcing idempotency by (projectId, deliveryKey).
type GitLabWebhookDelivery struct {
	ID          string    `json:"id"`
	ProjectID   string    `json:"projectId"`
	DeliveryKey string    `json:"deliveryKey"`
	EventType   string    `json:"eventType"`
	Action      string    `json:"action,omitempty"`
	Status      string    `json:"status"`
	Summary     string    `json:"summary,omitempty"`
	IssueID     string    `json:"issueId,omitempty"`
	RunID       string    `json:"runId,omitempty"`
	MRURL       string    `json:"mrUrl,omitempty"`
	CreatedAt   time.Time `json:"createdAt"`
}
