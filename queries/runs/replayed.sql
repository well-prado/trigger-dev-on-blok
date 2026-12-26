-- What a replay starts from, and the environment it goes to, when that is of the same project. `files` are to be copied to it first.
SELECT r.task, CASE WHEN c.path IS NOT NULL THEN json_build_array(json_build_object('id', r.id, 'from', (find_packet(o.id, r.payload)).key, 'to', 'packets/' || c.path)) END AS files,
  e.id AS "environmentId", e.archived_at IS NOT NULL AS archived, COALESCE(:queue, '') <> '' AND NOT EXISTS (SELECT 1 FROM queues q WHERE q.environment_id = e.id AND q.name = :queue) AS "queueMissing",
  COALESCE(:version, 'latest') NOT IN ('', 'latest') AND NOT EXISTS (SELECT 1 FROM workers w WHERE w.environment_id = e.id AND w.version = :version) AS "versionMissing",
  replay_of(r, e.id) || CASE WHEN o.type = 'DEVELOPMENT' THEN jsonb_build_object('region', NULL) ELSE '{}' END || CASE WHEN c.path IS NOT NULL THEN jsonb_build_object('payload', c.path) ELSE '{}' END AS old
FROM runs r JOIN environments o ON o.id = r.environment_id JOIN environments e ON e.id = COALESCE(NULLIF(:to, ''), o.id) AND e.project_id = o.project_id
  CROSS JOIN LATERAL (SELECT CASE WHEN e.id <> o.id AND r.payload_type = 'application/store' THEN copied_payload(r.payload, e.id, CAST(gen_random_uuid() AS text)) END AS path) c
WHERE r.id = :id AND (CAST(:from AS text) IS NULL OR o.id = :from)
