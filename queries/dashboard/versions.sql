-- The newest versions of an environment whose name holds what was typed.
SELECT COALESCE(json_agg(json_build_object('version', w.version, 'standing', version_standing(w.version, current_version(e))) ORDER BY w.created_at DESC), '[]') AS versions, COALESCE(:typed, '') <> '' AS "hasFilters"
FROM environments e LEFT JOIN LATERAL (
  SELECT v.version, v.created_at FROM workers v WHERE v.environment_id = e.id AND strpos(v.version, COALESCE(:typed, '')) > 0 ORDER BY v.created_at DESC LIMIT LEAST(COALESCE(CAST(:size AS integer), 25), 100)
) w ON true WHERE e.id = :environmentId AND w.version IS NOT NULL
