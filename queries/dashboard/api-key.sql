-- One key, beside the list. `root` is no row of its own, and keys here have no record of what they were used for.
SELECT CASE WHEN :id = 'root' THEN '{"apiKey": null, "usage": null}'::json ELSE json_build_object('apiKey', json_build_object('id', k.id, 'name', k.name, 'revokedAt', iso(k.revoked_at)), 'usage', NULL) END AS page
FROM environments e LEFT JOIN environment_keys k ON k.id = :id AND k.environment_id = COALESCE(e.parent_id, e.id) WHERE e.id = :environmentId AND (:id = 'root' OR k.id IS NOT NULL)
