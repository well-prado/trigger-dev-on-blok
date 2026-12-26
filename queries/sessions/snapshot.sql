-- Where the memory of a chat is kept; no row when there is no such session.
SELECT session_snapshot(s) AS key FROM find_session(:environmentId, :session) s WHERE s.id IS NOT NULL
