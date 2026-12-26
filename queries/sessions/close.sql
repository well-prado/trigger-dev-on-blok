-- Closes a session, and tells its run.
SELECT (a).* FROM close_session(:environmentId, :session, CAST(:reason AS text), CAST(:callingRunId AS text)) a
