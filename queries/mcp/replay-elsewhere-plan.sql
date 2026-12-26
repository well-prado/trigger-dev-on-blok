-- What replaying a run in another environment of its project does, in the words its person approves, or why it cannot be done. Always one row.
WITH asked AS (SELECT NULLIF(CAST(:version AS text), 'latest') AS version, CAST(:queue AS text) AS queue, CAST(:region AS text) AS region),
r AS (SELECT r.*, o.type AS from_type, o.slug AS from_name FROM runs r JOIN environments o ON o.id = r.environment_id WHERE r.id = :runId AND o.id = :environmentId),
e AS (SELECT *, slug || COALESCE(' branch ' || to_json(branch_name), '') AS shown FROM environments WHERE id = :to),
w AS (SELECT w.* FROM asked a CROSS JOIN e JOIN workers w ON w.environment_id = e.id AND CASE WHEN a.version IS NOT NULL THEN w.version = a.version WHEN e.type = 'DEVELOPMENT' THEN true ELSE w.id = e.current_worker_id END ORDER BY w.created_at DESC LIMIT 1),
t AS (SELECT t.queue FROM w JOIN worker_tasks t ON t.worker_id = w.id JOIN r ON r.task = t.task),
q AS (SELECT q.name FROM asked a CROSS JOIN r JOIN queues q ON q.environment_id = :to AND q.name = COALESCE(a.queue, r.queue))
SELECT CASE WHEN r.id IS NULL THEN 'Run not found. Pass the environment the run is in, and use list_runs to find it'
    WHEN e.type = 'PREVIEW' AND e.parent_id IS NULL THEN 'Pass targetBranch to replay into a preview branch'
    WHEN e.id = r.environment_id THEN 'The run is already in that environment. Use replay_run to replay it there'
    WHEN e.type = 'DEVELOPMENT' AND a.version IS NOT NULL THEN 'A replay into dev runs on the latest dev worker, so it can''t take a version'
    WHEN a.region IS NOT NULL AND 'DEVELOPMENT' IN (e.type, r.from_type) THEN 'region can''t be set when replaying from or into a dev environment'
    WHEN w.id IS NULL AND a.version IS NOT NULL THEN format('Version %s isn''t deployed in %s', to_json(a.version), e.shown)
    WHEN t.queue IS NULL AND e.type = 'DEVELOPMENT' THEN format('No dev worker has registered the %s task in %s', r.task, e.shown)
    WHEN t.queue IS NULL THEN format('The %s task isn''t in %s of %s. Deploy it there first, or pass another version', r.task, CASE WHEN a.version IS NULL THEN 'the current version' ELSE 'version ' || a.version END, e.shown)
    WHEN a.queue IS NOT NULL AND q.name IS NULL THEN format('Queue %s was not found in that environment', to_json(a.queue)) END AS problem,
  concat_ws(E'\n', format('Replay run %s of task %s from %s into %s. It makes a new run there, which is a real one.', r.id, to_json(r.task), r.from_name, e.shown), CASE WHEN e.paused THEN format('%s is paused; the run will queue.', e.shown) END,
    format('Version: %s', w.version), format('Queue: %s', to_json(COALESCE(q.name, t.queue))), 'What is not named above is as in the run it replays.') AS note,
  CASE WHEN e.type <> 'DEVELOPMENT' THEN w.version END AS version
FROM asked a LEFT JOIN r ON true LEFT JOIN e ON true LEFT JOIN w ON true LEFT JOIN t ON true LEFT JOIN q ON true
