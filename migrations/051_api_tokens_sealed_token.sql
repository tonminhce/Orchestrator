-- 051: Encrypted API token column (api_tokens.sealed_token)
--
-- Notes:
-- - sealed_token stores the API token encrypted with the platform key so the
--   owning signed-in user can select it directly on the "API Tokens" page and
--   copy the MCP onboarding prompt.
-- - The list endpoint (GET /api/auth/tokens) returns only the retrievable flag,
--   never plaintext; revoking a token clears this column.
-- - Legacy tokens that only stored token_hash remain NULL/empty (retrievable=false);
--   gorm incremental migration also adds this column.

SET @api_tokens_sealed_token_ddl = IF(
 (SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='api_tokens' AND column_name='sealed_token')=0,
 'ALTER TABLE api_tokens ADD COLUMN sealed_token TEXT NULL AFTER token_hash',
 'SELECT 1');
PREPARE api_tokens_sealed_token_stmt FROM @api_tokens_sealed_token_ddl;
EXECUTE api_tokens_sealed_token_stmt;
DEALLOCATE PREPARE api_tokens_sealed_token_stmt;
