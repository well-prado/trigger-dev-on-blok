-- The snapshots of a run made after one its runner saw, at most the last 50. The newest also says what ended a wait. No row when the run has no such snapshot. An
-- empty answer may be held, unless the runner is about to be frozen.
SELECT COALESCE((
  SELECT json_agg(message ORDER BY number) FROM (
    SELECT s.number, CASE WHEN s.id = r.snapshot_id THEN execution_message(r) ELSE json_build_object('version', '1', 'run', run_message(r), 'completedWaitpoints', json_build_array(),
      'snapshot', json_build_object('id', substr(s.id, 10), 'friendlyId', s.id, 'executionStatus', s.execution_status, 'description', s.description, 'createdAt', iso(s.created_at))) END AS message
    FROM run_snapshots s WHERE s.run_id = r.id AND s.number > seen.number ORDER BY s.number DESC LIMIT 50
  ) newer
), '[]') AS snapshots,
  r.snapshot_id = seen.id AND NOT EXISTS (SELECT FROM sandboxes b WHERE b.run_id = r.id AND b.state = 'freezing') AS hold
FROM runs r JOIN run_snapshots seen ON seen.run_id = r.id AND seen.id = :snapshotId
WHERE r.id = :id AND may_run(:caller, r.environment_id, :said)
