-- Asks the agent of a chat to stop, and forgets the chat; its session stays. No row: there is no such chat.
WITH c AS (SELECT k.* FROM mcp_chat(:userId, :client, :chatId) k JOIN sessions s ON s.id = k.session_id JOIN environments e ON e.id = s.environment_id WHERE mcp_refusal(e.organization_id, :client) IS NULL), told AS (
  SELECT write_session(s, 'in', '', CAST(json_build_object('kind', 'message', 'payload', json_build_object('chatId', c.chat_id, 'trigger', 'close')) AS text)) AS number
  FROM c JOIN sessions s ON s.id = c.session_id JOIN runs r ON r.id = s.current_run_id AND r.execution_status <> 'FINISHED' WHERE session_ended(s) IS NULL
), gone AS (UPDATE mcp_chats t SET active_until = now() FROM c WHERE t.session_id = c.session_id RETURNING t.session_id)
SELECT gone.session_id AS "sessionId", EXISTS (SELECT FROM told) AS "isTold" FROM gone
