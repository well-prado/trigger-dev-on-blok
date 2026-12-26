-- What a follower of the runs that have all of some tags does not know yet.
SELECT a.* FROM (
  SELECT shape_seen(CAST(:live AS text), CAST(:handle AS text), CAST(:cursor AS text)) AS seen, shape_floor(CAST(:handle AS text), CAST(:createdAt AS text)) AS floor,
    string_to_array(CAST(:tags AS text), ',') AS tags
) s
CROSS JOIN LATERAL (
  SELECT ARRAY(SELECT r FROM runs r WHERE r.environment_id = :environmentId AND r.created_at >= s.floor AND (s.tags IS NULL OR r.tags <> '{}' AND r.tags @> s.tags)
    AND changed_since(r.changed_in, s.seen) ORDER BY r.created_at DESC, r.id DESC LIMIT CASE WHEN s.seen IS NULL THEN 1000 END) AS rows
) f
CROSS JOIN LATERAL shape_answer(f.rows, s.seen, CAST(:offset AS text),
  COALESCE(CAST(:handle AS text), 'runs_' || CAST(extract(epoch FROM s.floor) * 1000 AS bigint) || '_' || new_id('')), CAST(:skipColumns AS text), CAST(:version AS text)) a
