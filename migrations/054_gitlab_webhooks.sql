-- 054_gitlab_webhooks.sql
-- Per-project Self-Hosted GitLab inbound webhook settings and idempotent delivery log.

CREATE TABLE IF NOT EXISTS gitlab_webhook_configs (
  project_id VARCHAR(64) NOT NULL,
  enabled TINYINT(1) NOT NULL DEFAULT 0,
  secret_token_hash VARCHAR(128) NOT NULL DEFAULT '',
  auto_rework_on_mention TINYINT(1) NOT NULL DEFAULT 1,
  auto_repair_on_pipeline_fail TINYINT(1) NOT NULL DEFAULT 1,
  max_pipeline_repairs INT NOT NULL DEFAULT 2,
  auto_intake_label VARCHAR(64) NOT NULL DEFAULT 'ai-factory',
  default_workflow_id VARCHAR(128) NOT NULL DEFAULT '',
  autonomy_mode VARCHAR(16) NOT NULL DEFAULT 'show',
  updated_at DATETIME(3) NULL,
  PRIMARY KEY (project_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gitlab_webhook_deliveries (
  id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NOT NULL,
  delivery_key VARCHAR(128) NOT NULL,
  event_type VARCHAR(64) NOT NULL DEFAULT '',
  action VARCHAR(64) NOT NULL DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'received',
  summary TEXT,
  issue_id VARCHAR(64) NOT NULL DEFAULT '',
  run_id VARCHAR(64) NOT NULL DEFAULT '',
  mr_url VARCHAR(512) NOT NULL DEFAULT '',
  created_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY idx_gitlab_webhook_delivery_key (project_id, delivery_key),
  KEY idx_gitlab_webhook_deliveries_project (project_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
