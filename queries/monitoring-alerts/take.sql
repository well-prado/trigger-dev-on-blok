-- Takes the alerts to evaluate now and ends those whose time is up.
SELECT id, lease FROM take_monitoring_alerts(CAST(:most AS integer))
