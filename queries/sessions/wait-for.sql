-- Makes a waitpoint of a run wait for the next record of a session. `problem` says why it cannot.
SELECT wait_for_session(:environmentId, :runId, :session, :io, :id, CAST(:lastSeen AS bigint), COALESCE(CAST(:format AS text), '') = 'record') AS problem
