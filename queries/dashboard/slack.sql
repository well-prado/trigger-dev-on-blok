-- The Slack workspace of an organization and the alert channels that write to it.
SELECT json_build_object('organization', json_build_object('id', o.id, 'slug', o.slug, 'title', o.title), 'teamName', i.team_name,
  'slackIntegration', CASE WHEN i.id IS NOT NULL THEN json_build_object('id', i.id, 'createdAt', iso(i.created_at)) END,
  'alertChannels', COALESCE((SELECT json_agg(json_build_object('id', c.id, 'name', c.name, 'enabled', c.enabled, 'createdAt', iso(c.created_at), 'project', json_build_object('id', p.id, 'slug', p.slug, 'name', p.name)) ORDER BY c.created_at DESC)
    FROM alert_channels c JOIN projects p ON p.id = c.project_id WHERE p.organization_id = o.id AND c.slack_integration_id = i.id), '[]')) AS page
FROM organizations o LEFT JOIN slack_integrations i ON i.organization_id = o.id AND i.deleted_at IS NULL
WHERE o.id = :organizationId AND EXISTS (SELECT FROM organization_members m WHERE m.organization_id = o.id AND m.user_id = :userId)
ORDER BY i.created_at DESC LIMIT 1
