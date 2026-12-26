-- Whether a run is one of a session, which is named by its id or by the one its maker gave it.
SELECT s.id FROM session_runs x JOIN sessions s ON s.id = x.session_id WHERE x.run_id = :runId AND (s.id = :session OR s.external_id = :session)
