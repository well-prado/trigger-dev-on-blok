-- What a task needs to write to a stream of a session by itself; no row when there is no such session.
SELECT answer FROM (SELECT init_session_stream(:environmentId, :session, :io, COALESCE(CAST(:channel AS text), ''), :origin, :token, :role = 'public') AS answer) i WHERE answer IS NOT NULL
