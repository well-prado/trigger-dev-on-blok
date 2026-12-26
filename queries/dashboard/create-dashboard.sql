INSERT INTO query_dashboards (organization_id, project_id, owner_id, title, description)
SELECT organization_id, project_id, :userId, :title, COALESCE(:description, '') FROM environments WHERE id = :environmentId
RETURNING id
