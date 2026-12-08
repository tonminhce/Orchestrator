-- 050: Disable / enable member accounts (users.disabled_at, users.disabled_by)
--
-- Notes:
-- - A non-null disabled_at indicates the account has been disabled by a platform
--   administrator: login is blocked, and existing sessions and API tokens are
--   invalidated immediately.
-- - disabled_by records the login name of the administrator who disabled the
--   account; both columns are cleared together when re-enabled.
-- - Disabling does not delete any user data; gorm incremental migration
--   (autoMigrateIncremental) also adds these two columns.

SET @users_disabled_at_ddl = IF(
 (SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='users' AND column_name='disabled_at')=0,
 'ALTER TABLE users ADD COLUMN disabled_at DATETIME(3) NULL AFTER platform_role',
 'SELECT 1');
PREPARE users_disabled_at_stmt FROM @users_disabled_at_ddl;
EXECUTE users_disabled_at_stmt;
DEALLOCATE PREPARE users_disabled_at_stmt;

SET @users_disabled_by_ddl = IF(
 (SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='users' AND column_name='disabled_by')=0,
 'ALTER TABLE users ADD COLUMN disabled_by VARCHAR(64) NOT NULL DEFAULT '''' AFTER disabled_at',
 'SELECT 1');
PREPARE users_disabled_by_stmt FROM @users_disabled_by_ddl;
EXECUTE users_disabled_by_stmt;
DEALLOCATE PREPARE users_disabled_by_stmt;
