-- The alerts of an environment, those that need someone first, or why there are none: a filter it does not have, a project or an environment that is not there.
SELECT CASE WHEN wrong.issues IS NOT NULL THEN 400 WHEN p.id IS NULL OR e.id IS NULL THEN 404 ELSE 200 END AS status, CAST(CASE
  WHEN wrong.issues IS NOT NULL THEN json_build_object('error', 'Invalid query', 'issues', wrong.issues)
  WHEN p.id IS NULL THEN json_build_object('error', 'Project not found')
  WHEN e.id IS NULL THEN json_build_object('error', 'Environment not found')
  ELSE json_build_object('alerts', COALESCE((SELECT json_agg(monitoring_alert_shown(a) || jsonb_build_object('name', COALESCE(a.name, a.shown_name)) ORDER BY a.attention DESC, a.created_at DESC)
    FROM (SELECT * FROM monitoring_alerts m WHERE m.environment_id = e.id AND (CAST(:lifecycle AS text) IS NULL OR m.lifecycle = :lifecycle) AND (CAST(:attention AS text) IS NULL OR m.attention = :attention)
      ORDER BY m.attention DESC, m.created_at DESC LIMIT 200) a), '[]')) END AS text) AS body
FROM (SELECT json_agg(json_build_object('code', code, 'path', json_build_array(field), 'message', message)) AS issues FROM (
    SELECT field, CASE WHEN said IS NULL THEN 'invalid_type' ELSE 'invalid_enum_value' END AS code,
      CASE WHEN said IS NULL THEN 'Required' ELSE format('Invalid enum value. Expected %s, received %L', (SELECT string_agg(quote_literal(o), ' | ') FROM unnest(options) o), said) END AS message
    FROM (VALUES ('environment', CAST(:stage AS text), ARRAY['dev', 'staging', 'prod', 'preview']), ('lifecycle', CAST(:lifecycle AS text), ARRAY['active', 'completed', 'expired', 'stopped']),
      ('attention', CAST(:attention AS text), ARRAY['clear', 'needs_attention'])) filter (field, said, options)
    WHERE CASE WHEN said IS NULL THEN field = 'environment' ELSE said <> ALL (options) END
    UNION ALL SELECT 'branch', 'custom', 'branch is only supported for the preview environment' WHERE CAST(:branch AS text) IS NOT NULL AND CAST(:stage AS text) IN ('dev', 'staging', 'prod')) one) wrong
LEFT JOIN projects p ON p.external_ref = :projectRef AND p.deleted_at IS NULL AND EXISTS (SELECT 1 FROM organization_members m JOIN organizations o ON o.id = m.organization_id AND o.deleted_at IS NULL WHERE m.organization_id = p.organization_id AND m.user_id = :userId)
LEFT JOIN LATERAL alerted_environment(p.id, :userId, :stage, :branch) e ON true
