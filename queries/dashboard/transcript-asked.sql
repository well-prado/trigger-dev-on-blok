-- Where the messages of a session are kept; no row when the environment has none like that.
SELECT session_snapshot(s) AS key FROM find_session(:environmentId, :session) s WHERE s.id IS NOT NULL
