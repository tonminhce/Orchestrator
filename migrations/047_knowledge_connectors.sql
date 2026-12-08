-- 047: Personal read-only knowledge connectors table (knowledge_connectors)
--
-- Background: Orqestra no longer embeds or hosts a built-in knowledge base engine;
-- instead, each user connects personal read-only knowledge connectors under their
-- own account (e.g., WeKnora REST, generic read-only knowledge MCP), strictly
-- scoped by the current runner/requester during conversations and LOOP runs.
--
-- Notes:
-- - gorm incremental migration (autoMigrateIncremental) also creates this table;
--   this script is for pre-provisioning or manual operator execution.
-- - secret_enc stores AES-256-GCM encrypted upstream credentials JSON and is never
--   returned to the frontend.
-- - Legacy tables knowledge_settings / knowledge_submissions are kept without
--   destructive drops.

CREATE TABLE IF NOT EXISTS knowledge_connectors (
  id            VARCHAR(64) NOT NULL PRIMARY KEY,
  owner_user_id BIGINT NOT NULL DEFAULT 0,
  name          VARCHAR(128) NOT NULL,
  type          VARCHAR(32) NOT NULL,
  endpoint      TEXT NOT NULL,
  config_json   JSON NULL,
  secret_enc    TEXT NULL,
  enabled       TINYINT(1) NOT NULL DEFAULT 1,
  created_at    DATETIME(3) NULL,
  updated_at    DATETIME(3) NULL,
  KEY idx_knowledge_connectors_owner (owner_user_id)
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
