-- Takes the turn to send to a chat. No row: there is no such chat. `isMine` is false while another message is being answered.
WITH c AS (SELECT k.* FROM mcp_chat(:userId, :client, :chatId) k JOIN sessions s ON s.id = k.session_id JOIN environments e ON e.id = s.environment_id WHERE mcp_refusal(e.organization_id, :client) IS NULL), taken AS (
  UPDATE mcp_chats t SET busy_until = now() + interval '100 seconds', active_until = now() + interval '24 hours' FROM c WHERE t.session_id = c.session_id AND t.busy_until < now() RETURNING t.session_id
)
SELECT c.session_id AS "sessionId", CAST(c.last_seen AS integer) AS "lastSeen", c.is_answering AS "isAnswering", EXISTS (SELECT FROM taken) AS "isMine" FROM c WHERE c.session_id IS NOT NULL
