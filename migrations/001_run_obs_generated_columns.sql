-- 001: Baseline MySQL generated columns for run observability tables
--
-- Background: run_telemetry / run_logs store event bodies as a JSON payload,
-- while run detail telemetry filtering (internal/repo/runs.go adapterSQLFilter)
-- and analytics coverage aggregation (internal/repo/analytics.go queryAnalyticsCoverage)
-- reference the generated columns adapter / level directly on MySQL.
-- Historically created at startup by migrations/schema.sql; after the 2026-09
-- refactor (moving migrations out of the startup path), this baseline must be
-- executed manually, hence this script.
--
-- Notes:
-- - Required for MySQL only; SQLite and in-memory tests fall back to in-code
--   JSON parsing (isMySQL() branch).
-- - Adding STORED generated columns on large tables triggers a table rebuild;
--   run during a maintenance window.
-- - MySQL 8.0 does not support ADD COLUMN IF NOT EXISTS, so this script is not
--   idempotent; check information_schema.columns first to confirm the columns do
--   not already exist.
-- - gorm AutoMigrate is unaware of this script: run it after the tables exist,
--   and AutoMigrate will not drop existing generated columns.

ALTER TABLE run_telemetry
  ADD COLUMN adapter VARCHAR(255)
    GENERATED ALWAYS AS (COALESCE(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(payload, '$.source.adapter')), ''), 'unknown')) STORED,
  ADD KEY idx_run_telemetry_run_adapter (run_id, adapter);

ALTER TABLE run_logs
  ADD COLUMN level VARCHAR(32)
    GENERATED ALWAYS AS (COALESCE(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(payload, '$.level')), ''), 'info')) STORED,
  ADD KEY idx_run_logs_run_level (run_id, level);
