-- The whole name of a queue somebody asks the numbers of, and whose it is.
SELECT json_build_object('id', id, 'projectId', project_id, 'organizationId', organization_id) AS environment,
  CASE WHEN CAST(:type AS text) = 'task' AND NOT starts_with(name, 'task/') THEN 'task/' || name ELSE name END AS queue
FROM environments, (SELECT replace(:name, '%2F', '/') AS name) AS asked WHERE id = :environmentId
