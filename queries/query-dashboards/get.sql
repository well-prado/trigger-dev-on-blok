SELECT dashboard_object(d) AS dashboard
FROM query_dashboards d WHERE d.id = :dashboardId AND d.organization_id = (SELECT organization_id FROM environments WHERE id = :environmentId)
