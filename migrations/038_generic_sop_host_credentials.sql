-- Run after 033_generic_sop_mr_node.sql and the Git credential cutover.
-- Replace the shipped authentication instruction in the built-in MR roles.
-- Compare catalog IDs byte-for-byte across JSON and table collations.
SET NAMES utf8mb4;

SET @old_mr_auth = 'For GitHub repositories, prefer the configured GitHub MCP; if unavailable, call the GitHub API via curl using the token from $AGENTFLOW_GIT_TOKEN; for other hosting platforms, use their configured MCP.';
SET @new_mr_auth = 'Use the hosting platform CLI (such as gh or glab) or configured MCP, or consult the platform''s official API. When an API call needs a token, retrieve it via git credential fill for the repository host and keep it in process memory only.';

UPDATE generic_templates t
JOIN JSON_TABLE(t.payload, '$.Agents[*]' COLUMNS (
    agent_order FOR ORDINALITY,
    agent_id VARCHAR(64) PATH '$.id',
    agent_prompt TEXT PATH '$.prompt'
)) a ON CAST(a.agent_id AS BINARY) = CAST(CONCAT(t.id, '-mr') AS BINARY)
SET t.payload = JSON_SET(t.payload, CONCAT('$.Agents[', a.agent_order - 1, '].prompt'),
    REPLACE(a.agent_prompt, @old_mr_auth, @new_mr_auth)),
    t.updated_at = UTC_TIMESTAMP()
WHERE t.id IN ('generic-backend-delivery', 'generic-frontend-delivery', 'issue-fix-production')
  AND INSTR(a.agent_prompt, @old_mr_auth) > 0;
