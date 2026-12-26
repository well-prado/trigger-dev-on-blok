-- One session of an environment, by its id or its name.
SELECT session_message(s) AS session FROM find_session(:environmentId, :session) s WHERE s.id IS NOT NULL
