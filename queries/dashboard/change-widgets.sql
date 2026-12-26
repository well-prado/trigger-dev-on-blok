-- One change to the widgets of a dashboard.
SELECT change_dashboard_widgets(:organizationId, :dashboardId, CAST(:asked AS jsonb), CAST(:widgets AS jsonb) -> 0) AS done
