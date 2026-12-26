-- How many runs each run of a list started, at any depth, by their status.
SELECT COALESCE(json_agg(json_build_object('friendlyId', i.id, 'statuses', COALESCE((
    SELECT json_agg(json_build_object('status', c.status, 'count', c.count)) FROM (
      SELECT run_status(CAST(r AS runs)) AS status, count(*) AS count FROM runs r WHERE r.root_id = i.id AND r.environment_id = :environmentId GROUP BY 1) c), '[]')) ORDER BY i.place), '[]') AS runs
FROM unnest(string_to_array(NULLIF(:runIds, ''), ',')) WITH ORDINALITY i (id, place)
