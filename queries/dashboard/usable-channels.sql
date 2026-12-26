-- The channels alerts can tell, in one environment or in any, and what the form of a new one needs when it is asked for.
SELECT COALESCE(json_agg(json_build_object('id', c.id, 'name', c.name, 'type', upper(c.kind)) ORDER BY c.name), '[]') AS channels,
  json_build_object('used', (SELECT count(*) FROM alert_channels a WHERE a.project_id = :projectId), 'limit', 100000000) AS limits
FROM alert_channels c LEFT JOIN environments e ON e.id = NULLIF(CAST(:environmentId AS text), '') AND e.project_id = c.project_id
WHERE c.project_id = :projectId AND c.enabled AND (c.kind <> 'slack' OR c.slack_integration_id IS NOT NULL) AND (NULLIF(CAST(:environmentId AS text), '') IS NULL OR e.type = ANY (c.environment_types))
