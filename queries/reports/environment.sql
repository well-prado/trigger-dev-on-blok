-- The environment a report is about, and how many of its runs wait now. `format` is there for an agent that asks for colours.
SELECT json_build_object('id', e.id, 'slug', e.slug, 'projectId', e.project_id, 'projectRef', p.external_ref, 'organizationId', e.organization_id) AS environment,
  CAST((SELECT count(*) FROM runs r WHERE r.environment_id = e.id AND r.execution_status = 'QUEUED') AS integer) AS waiting,
  CASE WHEN CAST(:color AS boolean) THEN 'ansi' END AS format
FROM environments e JOIN projects p ON p.id = e.project_id WHERE e.id = :environmentId
