-- One page of the runs of a session; null when the session, or the run asked for, is not there.
SELECT session_runs_page(:environmentId, :session, CAST(:asked AS jsonb)) AS page
