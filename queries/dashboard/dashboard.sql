-- A dashboard people made, for its page.
SELECT dashboard_drawn(d) AS dashboard, possible_tasks(:environmentId) AS tasks, question_history(d.organization_id) AS history FROM query_dashboards d WHERE d.id = :dashboardId AND d.organization_id = :organizationId
