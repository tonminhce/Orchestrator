-- 055_holdout_scenarios.sql
-- In-Platform Holdout Verification Suite (isolated from Coder agents, built from specs, reviews, and bugs).

CREATE TABLE IF NOT EXISTS holdout_scenarios (
  id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NOT NULL,
  title VARCHAR(255) NOT NULL,
  description TEXT,
  source VARCHAR(32) NOT NULL DEFAULT 'manual',
  source_ref VARCHAR(128) NOT NULL DEFAULT '',
  check_type VARCHAR(32) NOT NULL DEFAULT 'assertion',
  target_url VARCHAR(512) NOT NULL DEFAULT '',
  http_method VARCHAR(16) NOT NULL DEFAULT 'GET',
  expected_status INT NOT NULL DEFAULT 200,
  expected_contains TEXT,
  script TEXT,
  blind TINYINT(1) NOT NULL DEFAULT 1,
  enabled TINYINT(1) NOT NULL DEFAULT 1,
  autonomy_tier VARCHAR(16) NOT NULL DEFAULT 'show',
  created_by BIGINT NOT NULL DEFAULT 0,
  created_at DATETIME(3) NULL,
  updated_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY idx_holdout_scenarios_project (project_id, enabled, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS holdout_evaluations (
  id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NOT NULL,
  run_id VARCHAR(64) NOT NULL DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'passed',
  total INT NOT NULL DEFAULT 0,
  passed INT NOT NULL DEFAULT 0,
  failed INT NOT NULL DEFAULT 0,
  results_json LONGTEXT,
  triggered_by BIGINT NOT NULL DEFAULT 0,
  created_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY idx_holdout_evaluations_project (project_id, created_at),
  KEY idx_holdout_evaluations_run (run_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
