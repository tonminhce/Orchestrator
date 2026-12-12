-- 060_spec_kit_ai_chat.sql
-- Persists per-requirement AI Spec Architect chat transcript alongside Spec Kit artifacts.

SET @sk_chat_ddl = IF(
 (SELECT COUNT(*) FROM information_schema.tables
  WHERE table_schema=DATABASE() AND table_name='issue_spec_kits') > 0
 AND (SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='issue_spec_kits' AND column_name='chat_history_json') = 0,
 'ALTER TABLE issue_spec_kits ADD COLUMN chat_history_json MEDIUMTEXT NULL',
 'SELECT 1');
PREPARE sk_chat_stmt FROM @sk_chat_ddl;
EXECUTE sk_chat_stmt;
DEALLOCATE PREPARE sk_chat_stmt;
