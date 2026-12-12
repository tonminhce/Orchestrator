-- 057_project_shared_knowledge_and_governance.sql
-- Adds Project-Shared Knowledge Base scoping to knowledge_connectors and
-- introduces per-project GitLab Service Identity & Token Budget Caps.

SET @kc_scope_ddl = IF(
 (SELECT COUNT(*) FROM information_schema.tables
  WHERE table_schema=DATABASE() AND table_name='knowledge_connectors') > 0
 AND (SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='knowledge_connectors' AND column_name='scope') = 0,
 'ALTER TABLE knowledge_connectors ADD COLUMN scope VARCHAR(16) NOT NULL DEFAULT ''personal''',
 'SELECT 1');
PREPARE kc_scope_stmt FROM @kc_scope_ddl;
EXECUTE kc_scope_stmt;
DEALLOCATE PREPARE kc_scope_stmt;

SET @kc_project_ddl = IF(
 (SELECT COUNT(*) FROM information_schema.tables
  WHERE table_schema=DATABASE() AND table_name='knowledge_connectors') > 0
 AND (SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='knowledge_connectors' AND column_name='project_id') = 0,
 'ALTER TABLE knowledge_connectors ADD COLUMN project_id VARCHAR(64) NOT NULL DEFAULT ''''',
 'SELECT 1');
PREPARE kc_project_stmt FROM @kc_project_ddl;
EXECUTE kc_project_stmt;
DEALLOCATE PREPARE kc_project_stmt;

SET @kc_project_idx_ddl = IF(
 (SELECT COUNT(*) FROM information_schema.tables
  WHERE table_schema=DATABASE() AND table_name='knowledge_connectors') > 0
 AND (SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema=DATABASE() AND table_name='knowledge_connectors' AND index_name='idx_knowledge_connectors_project') = 0,
 'ALTER TABLE knowledge_connectors ADD INDEX idx_knowledge_connectors_project (project_id, scope)',
 'SELECT 1');
PREPARE kc_project_idx_stmt FROM @kc_project_idx_ddl;
EXECUTE kc_project_idx_stmt;
DEALLOCATE PREPARE kc_project_idx_stmt;

CREATE TABLE IF NOT EXISTS project_governance (
  project_id VARCHAR(64) NOT NULL,
  service_identity_enabled TINYINT(1) NOT NULL DEFAULT 0,
  service_account_name VARCHAR(128) NOT NULL DEFAULT '',
  gitlab_host VARCHAR(255) NOT NULL DEFAULT '',
  gitlab_token_enc TEXT,
  allowed_scopes VARCHAR(255) NOT NULL DEFAULT 'write_repository,api',
  daily_token_budget BIGINT NOT NULL DEFAULT 0,
  monthly_token_budget BIGINT NOT NULL DEFAULT 0,
  budget_action VARCHAR(16) NOT NULL DEFAULT 'block',
  updated_by BIGINT NOT NULL DEFAULT 0,
  updated_at DATETIME(3) NULL,
  PRIMARY KEY (project_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
