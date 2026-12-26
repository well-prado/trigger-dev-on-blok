-- What was written to a session since the page last looked; no row when there is no such session.
SELECT answer FROM (SELECT look_at_session(:environmentId, :session, :io, CAST(:channel AS text), CAST(:lastSeen AS text), CAST(NULL AS text), CAST(:wait AS text), CAST(NULL AS text), false) AS answer) l WHERE answer IS NOT NULL
