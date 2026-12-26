-- One alert of an environment with the last 50 things that happened to it and, for a group, the alerts in it.
SELECT monitoring_alert_shown(a) || jsonb_build_object('name', COALESCE(a.name, a.shown_name)) AS alert,
  COALESCE((SELECT json_agg(monitoring_event_shown(v) ORDER BY v.at DESC) FROM (SELECT * FROM monitoring_alert_events WHERE alert_id = a.id ORDER BY at DESC LIMIT 50) v), '[]') AS events,
  COALESCE((SELECT json_agg(json_build_object('id', m.id, 'name', COALESCE(m.name, m.shown_name), 'lifecycle', m.lifecycle, 'attention', m.attention) ORDER BY m.created_at, m.id) FROM monitoring_alerts m WHERE m.group_id = a.id), '[]') AS members
FROM monitoring_alerts a WHERE a.id = :id AND a.environment_id = :environmentId
