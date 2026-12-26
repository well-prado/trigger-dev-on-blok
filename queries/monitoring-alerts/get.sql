-- One alert of a project with the last 50 things that happened to it.
SELECT CAST(json_build_object('alert', monitoring_alert_shown(a), 'environmentType', e.type,
  'events', COALESCE((SELECT json_agg(monitoring_event_shown(v) ORDER BY v.at DESC) FROM (SELECT * FROM monitoring_alert_events WHERE alert_id = a.id ORDER BY at DESC LIMIT 50) v), '[]')) AS text) AS alert
FROM monitoring_alerts a JOIN environments e ON e.id = a.environment_id AND e.project_id = :projectId WHERE a.id = :id
