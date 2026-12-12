-- 058_merge_queue_refinery.sql
-- Adds GitLab Speculative Merge Queue ("Refinery") configuration and queue items
-- with Spec-Aware Semantic Conflict Resolution support.

CREATE TABLE IF NOT EXISTS merge_queue_configs (
  project_id VARCHAR(64) NOT NULL,
  enabled TINYINT(1) NOT NULL DEFAULT 0,
  mode VARCHAR(24) NOT NULL DEFAULT 'orqestra',
  target_branch VARCHAR(128) NOT NULL DEFAULT 'main',
  auto_enqueue_on_ship TINYINT(1) NOT NULL DEFAULT 1,
  auto_enqueue_on_approve TINYINT(1) NOT NULL DEFAULT 0,
  require_holdout_green TINYINT(1) NOT NULL DEFAULT 1,
  require_ci_green TINYINT(1) NOT NULL DEFAULT 1,
  spec_aware_conflict_resolve TINYINT(1) NOT NULL DEFAULT 1,
  max_conflict_retries INT NOT NULL DEFAULT 2,
  speculative_batch_size INT NOT NULL DEFAULT 2,
  notify_telegram TINYINT(1) NOT NULL DEFAULT 1,
  updated_by BIGINT NOT NULL DEFAULT 0,
  updated_at DATETIME(3) NULL,
  PRIMARY KEY (project_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS merge_queue_items (
  id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NOT NULL,
  repository_id VARCHAR(128) NOT NULL DEFAULT '',
  target_branch VARCHAR(128) NOT NULL DEFAULT 'main',
  issue_id VARCHAR(64) NOT NULL DEFAULT '',
  run_id VARCHAR(64) NOT NULL DEFAULT '',
  mr_url VARCHAR(512) NOT NULL DEFAULT '',
  mr_project VARCHAR(255) NOT NULL DEFAULT '',
  mr_iid INT NOT NULL DEFAULT 0,
  source_branch VARCHAR(255) NOT NULL DEFAULT '',
  title VARCHAR(255) NOT NULL DEFAULT '',
  autonomy_tier VARCHAR(16) NOT NULL DEFAULT 'show',
  priority INT NOT NULL DEFAULT 0,
  position INT NOT NULL DEFAULT 0,
  status VARCHAR(24) NOT NULL DEFAULT 'queued',
  ci_status VARCHAR(32) NOT NULL DEFAULT 'unknown',
  holdout_status VARCHAR(32) NOT NULL DEFAULT 'pending',
  conflict_files_json TEXT,
  spec_context MEDIUMTEXT,
  conflict_attempts INT NOT NULL DEFAULT 0,
  last_error TEXT,
  enqueued_by BIGINT NOT NULL DEFAULT 0,
  enqueued_at DATETIME(3) NULL,
  started_at DATETIME(3) NULL,
  merged_at DATETIME(3) NULL,
  updated_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  INDEX idx_merge_queue_project_status (project_id, status, position),
  INDEX idx_merge_queue_mr (project_id, mr_project, mr_iid)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
