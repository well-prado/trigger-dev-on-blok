-- Sends something to a session, or adds to what its task says. `leftRun` alone: nothing was sent yet, for that run is still stopping.
SELECT (a.answered).*, a.left_run AS "leftRun" FROM append_to_session(:environmentId, :session, :io, COALESCE(CAST(:channel AS text), ''), :sent, CAST(:part AS text), :role = 'public') a
