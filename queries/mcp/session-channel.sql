-- The stream of a channel of a session. No row when there is no such session.
SELECT session_stream(s.environment_id, session_key(s), COALESCE(:io, 'out'), COALESCE(CAST(:channel AS text), '')) AS stream, session_ended(s) IS NULL AS "isAwaitable"
FROM find_session(:environmentId, :session) s WHERE s.id IS NOT NULL
