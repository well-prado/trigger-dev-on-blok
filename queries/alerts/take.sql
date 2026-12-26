-- Takes the alerts to send now.
SELECT id FROM take_alerts(CAST(:most AS integer))
