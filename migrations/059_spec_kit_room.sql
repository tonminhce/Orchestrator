-- 059_spec_kit_room.sql
-- Adds GitHub Spec-Kit style Project Constitution (constitution.md) and
-- per-requirement structured Spec Kit artifacts (spec.md, clarifications,
-- plan.md, tasks.md, sign-off gate, and locked Spec-to-Holdout IDs).

CREATE TABLE IF NOT EXISTS project_constitutions (
  project_id VARCHAR(64) NOT NULL,
  title VARCHAR(160) NOT NULL DEFAULT 'Project Constitution',
  content MEDIUMTEXT,
  require_signed_spec_for_dispatch TINYINT(1) NOT NULL DEFAULT 0,
  version INT NOT NULL DEFAULT 1,
  updated_by BIGINT NOT NULL DEFAULT 0,
  updated_at DATETIME(3) NULL,
  PRIMARY KEY (project_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS issue_spec_kits (
  issue_id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NOT NULL,
  phase VARCHAR(24) NOT NULL DEFAULT 'specify',
  status VARCHAR(24) NOT NULL DEFAULT 'draft',
  autonomy_mode VARCHAR(16) NOT NULL DEFAULT 'show',
  diff_budget_files INT NOT NULL DEFAULT 15,
  diff_budget_loc INT NOT NULL DEFAULT 500,
  spec_md MEDIUMTEXT,
  clarifications_json TEXT,
  plan_md MEDIUMTEXT,
  tasks_md MEDIUMTEXT,
  constitution_version INT NOT NULL DEFAULT 0,
  locked_holdout_ids_json TEXT,
  signed_off_by BIGINT NOT NULL DEFAULT 0,
  signed_off_by_name VARCHAR(128) NOT NULL DEFAULT '',
  signed_off_at DATETIME(3) NULL,
  updated_by BIGINT NOT NULL DEFAULT 0,
  updated_at DATETIME(3) NULL,
  PRIMARY KEY (issue_id),
  INDEX idx_issue_spec_kits_project_status (project_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
