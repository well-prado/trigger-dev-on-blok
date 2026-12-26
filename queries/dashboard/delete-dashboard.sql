-- Deletes a dashboard and the favorite of the person that led to it.
SELECT delete_dashboard(:organizationId, :dashboardId, :userId) AS title
