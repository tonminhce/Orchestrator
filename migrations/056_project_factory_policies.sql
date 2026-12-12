-- 056_project_factory_policies.sql
-- Per-project Ship / Show / Ask autonomy guardrails and Holdout Gate settings.

CREATE TABLE IF NOT EXISTS project_factory_policies (
  project_id VARCHAR(64) NOT NULL,
  enabled TINYINT(1) NOT NULL DEFAULT 1,
  max_autonomy_mode VARCHAR(16) NOT NULL DEFAULT 'ship',
  ship_max_files INT NOT NULL DEFAULT 5,
  ship_max_loc INT NOT NULL DEFAULT 150,
  show_max_files INT NOT NULL DEFAULT 20,
  show_max_loc INT NOT NULL DEFAULT 600,
  ask_path_patterns_json TEXT,
  require_holdout_for_ship TINYINT(1) NOT NULL DEFAULT 1,
  require_zero_deleted_tests_for_ship TINYINT(1) NOT NULL DEFAULT 1,
  max_holdout_reworks INT NOT NULL DEFAULT 2,
  auto_merge_on_ship TINYINT(1) NOT NULL DEFAULT 0,
  updated_at DATETIME(3) NULL,
  PRIMARY KEY (project_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
