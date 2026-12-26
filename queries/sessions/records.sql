-- The records of a stream of a session after a number.
SELECT (a).* FROM session_records(:environmentId, :session, :io, COALESCE(CAST(:channel AS text), ''), CAST(:after AS text), :role = 'public') a
