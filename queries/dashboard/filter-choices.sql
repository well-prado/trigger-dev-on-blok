-- What the filters of the runs page may name in an environment: the tasks of the version that runs now, its queues, its newest versions and the tags of 30 days.
SELECT (SELECT COALESCE(json_agg(json_build_object('slug', t.task, 'triggerSource', trigger_source(t.trigger_source)) ORDER BY t.task), '[]') FROM worker_tasks t WHERE t.worker_id = current_worker(e.id)) AS tasks,
  (SELECT COALESCE(json_agg(name ORDER BY name), '[]') FROM (SELECT q.name FROM queues q WHERE q.environment_id = e.id AND q.name NOT LIKE 'limit/%' ORDER BY q.name LIMIT 100) q) AS queues,
  (SELECT COALESCE(json_agg(json_build_object('version', version, 'standing', version_standing(version, current_version(e))) ORDER BY created_at DESC), '[]')
    FROM (SELECT w.version, w.created_at FROM workers w WHERE w.environment_id = e.id ORDER BY w.created_at DESC LIMIT 25) w) AS versions,
  (SELECT COALESCE(json_agg(tag ORDER BY used DESC, tag), '[]') FROM (
    SELECT t.tag, count(*) AS used FROM runs r, unnest(r.tags) t (tag) WHERE r.environment_id = e.id AND r.created_at > now() - interval '30 days' GROUP BY t.tag ORDER BY used DESC, t.tag LIMIT 100) t) AS tags
FROM environments e WHERE e.id = :environmentId
