DELETE FROM query_dashboards WHERE id = :dashboardId AND organization_id = (SELECT organization_id FROM environments WHERE id = :environmentId) RETURNING id
