-- The alerts of an environment, those that need someone first.
SELECT COALESCE(json_agg(monitoring_alert_shown(CAST(a AS monitoring_alerts)) || jsonb_build_object('name', COALESCE(a.name, a.shown_name)) ORDER BY a.attention DESC, a.created_at DESC), '[]') AS alerts
FROM (SELECT * FROM monitoring_alerts m WHERE m.environment_id = :environmentId AND (CAST(:lifecycle AS text) IS NULL OR m.lifecycle = :lifecycle) AND (CAST(:attention AS text) IS NULL OR m.attention = :attention)
  ORDER BY m.attention DESC, m.created_at DESC LIMIT 200) a
