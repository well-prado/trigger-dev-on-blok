-- Sends a message to a chat, unless the reply before it is still coming.
SELECT is_sent AS "isSent", problem, left_run AS "leftRun" FROM tell_mcp_chat(:sessionId, :message, :isOver, CAST(:lastSeen AS bigint))
