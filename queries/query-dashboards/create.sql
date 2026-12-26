INSERT INTO query_dashboards AS d (organization_id, project_id, title, description, widgets)
SELECT e.organization_id, e.project_id, regexp_replace(:title, '^\s+|\s+$', '', 'g'), COALESCE(:description, ''), place_widgets(CAST(:widgets AS jsonb), '[]') FROM environments e WHERE e.id = :environmentId
RETURNING dashboard_object(d) AS dashboard
