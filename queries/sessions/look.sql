-- What a reader of a stream of a session does not have yet; no row when there is no such session.
SELECT answer FROM (SELECT look_at_session(:environmentId, :session, :io, COALESCE(CAST(:channel AS text), ''), CAST(:lastSeen AS text), CAST(:start AS text), CAST(:wait AS text), CAST(:settled AS text), :role = 'public') AS answer) l WHERE answer IS NOT NULL
