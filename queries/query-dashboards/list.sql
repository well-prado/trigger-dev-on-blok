SELECT COALESCE(json_agg(dashboard_summary(d) ORDER BY d.created_at DESC, d.id), '[]') AS dashboards
FROM query_dashboards d WHERE d.organization_id = (SELECT organization_id FROM environments WHERE id = :environmentId)
