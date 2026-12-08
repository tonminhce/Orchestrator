-- 002: Baseline tables for knowledge base integration (lightcloud kb)
--
-- Background: The sidebar "Knowledge Base" module stores platform-level
-- upstream connections (endpoint, MCP token, per-project knowledge source
-- scope) and curated entries pending human review before being written back
-- to the knowledge base.
--
-- Notes:
-- - gorm incremental migration (autoMigrateIncremental) also creates these two
--   tables; this script is provided for manual execution with read-only DDL
--   accounts or pre-provisioned environments and is safe to re-run.
-- - knowledge_settings.token holds the upstream Bearer Token in its own column;
--   payload never contains credentials.

CREATE TABLE IF NOT EXISTS knowledge_settings (
  id         VARCHAR(64) NOT NULL PRIMARY KEY,
  payload    JSON NULL,
  token      TEXT NULL,
  updated_at DATETIME(3) NULL
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS knowledge_submissions (
  id          VARCHAR(64) NOT NULL PRIMARY KEY,
  project_id  VARCHAR(64) NULL,
  run_id      VARCHAR(64) NULL,
  artifact_id VARCHAR(64) NULL,
  status      VARCHAR(32) NULL,
  payload     JSON NULL,
  created_at  DATETIME(3) NULL,
  updated_at  DATETIME(3) NULL,
  KEY idx_knowledge_submissions_project (project_id),
  KEY idx_knowledge_submissions_run (run_id),
  KEY idx_knowledge_submissions_artifact (artifact_id),
  KEY idx_knowledge_submissions_status (status)
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
