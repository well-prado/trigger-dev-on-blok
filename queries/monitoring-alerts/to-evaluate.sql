-- An alert as it is evaluated, whose rows it reads and, of a group, the alerts it speaks for. No row when someone else has it by now.
SELECT CAST(monitoring_alert_shown(a) AS json) AS alert, json_build_object('id', e.id, 'slug', e.slug, 'projectId', p.id, 'projectRef', p.external_ref, 'organizationId', p.organization_id) AS environment,
  COALESCE((SELECT json_agg(monitoring_alert_shown(m) || jsonb_build_object('name', m.shown_name) ORDER BY m.created_at, m.id) FROM monitoring_alerts m WHERE m.group_id = a.id), '[]') AS members
FROM monitoring_alerts a JOIN environments e ON e.id = a.environment_id JOIN projects p ON p.id = e.project_id WHERE a.id = :id AND a.lease = :lease
