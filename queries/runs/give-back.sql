-- A run its supervisor could not start goes back to its queue. Refused, the answer says not to ask again: it would never be taken.
SELECT CASE WHEN g.goes_on IS NULL THEN 409 ELSE 200 END AS status, CASE WHEN g.goes_on IS NULL THEN 'false' ELSE 'true' END AS "shouldRetry",
  CASE WHEN g.goes_on IS NULL THEN json_build_object('error', 'The run is not at this snapshot', 'latestExecutionStatus', (SELECT execution_status FROM runs WHERE id = :id AND may_run(:caller, environment_id, :said)))
    WHEN :outcome = 'release' THEN json_build_object('ok', true, 'requeued', g.goes_on)
    ELSE json_build_object('ok', true) END AS body
FROM (SELECT (SELECT give_back_run(r.id, :snapshotId, :reason, :outcome = 'fail') FROM runs r WHERE r.id = :id AND may_run(:caller, r.environment_id, :said)) AS goes_on) g
