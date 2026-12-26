-- Makes a region the one of the project's runs that name none.
SELECT CASE WHEN g.id IS NULL THEN 'Region not found' WHEN a.answer ->> 'status' = '403' THEN 'You don''t have permission to change the default region' ELSE a.answer -> 'body' ->> 'error' END AS problem,
  'Set ' || g.name || ' as default' AS said
FROM environments e JOIN projects p ON p.id = e.project_id LEFT JOIN worker_groups g ON g.id = :regionId AND NOT g.hidden
CROSS JOIN LATERAL (SELECT choose_region(:userId, p.external_ref, g.name) AS answer OFFSET 0) a WHERE e.id = :environmentId
