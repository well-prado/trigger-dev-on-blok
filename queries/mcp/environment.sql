-- The environment as what is measured in ClickHouse knows it, and whether it is paused.
SELECT json_build_object('id', id, 'projectId', project_id, 'organizationId', organization_id) AS environment, paused FROM environments WHERE id = :environmentId
