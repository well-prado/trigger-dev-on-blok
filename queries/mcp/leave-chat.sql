-- Keeps how far a reply was read, and lets the next message in.
UPDATE mcp_chats SET last_seen = CAST(:lastSeen AS bigint), is_answering = NOT :isOver, busy_until = '-infinity' WHERE session_id = :sessionId
