-- What there is for an alert a person wants to make: the project, the environment it names and the channels that can be told of it. Always one row.
SELECT CASE WHEN p.id IS NOT NULL THEN json_build_object('id', p.id, 'organizationId', p.organization_id) END AS project, CASE WHEN e.id IS NOT NULL THEN json_build_object('id', e.id, 'type', e.type) END AS environment, e.id AS "environmentId",
  ARRAY(SELECT c.id FROM alert_channels c WHERE c.project_id = p.id AND c.enabled AND e.type = ANY (c.environment_types) AND (c.kind <> 'slack' OR c.slack_integration_id IS NOT NULL)) AS channels
FROM (SELECT CAST(:asked AS json) AS body) asked
LEFT JOIN projects p ON p.external_ref = :projectRef AND p.deleted_at IS NULL AND EXISTS (SELECT 1 FROM organization_members m JOIN organizations o ON o.id = m.organization_id AND o.deleted_at IS NULL WHERE m.organization_id = p.organization_id AND m.user_id = :userId)
LEFT JOIN LATERAL alerted_environment(p.id, :userId, asked.body ->> 'environment', asked.body ->> 'branch') e ON true
