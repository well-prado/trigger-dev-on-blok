-- Closes a session and tells its run; no row when there is none like that.
SELECT CASE WHEN s.closed_at IS NULL THEN 'Closed session' ELSE 'Session already closed' END AS said, (close_session(:environmentId, s.id, COALESCE(NULLIF(btrim(CAST(:reason AS text)), ''), 'closed-from-dashboard'), CAST(NULL AS text))).status
FROM find_session(:environmentId, :session) s WHERE s.id IS NOT NULL
