-- Resolves an alert, stops it, or takes a group apart.
SELECT (a).status, (a).body FROM act_on_monitoring_alert(:projectId, :userId, :id, :action) a
