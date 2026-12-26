-- Which side menu the account pages lead back to.
SELECT json_build_object('sidebarContext', (
  SELECT json_build_object('organization', json_build_object('slug', o.slug), 'project', json_build_object('slug', p.slug), 'environment', json_build_object('slug', e.slug),
    'featureFlags', CAST(CAST(dashboard_organization(o) -> 'featureFlags' AS jsonb) || jsonb_build_object('alertsEnabled', COALESCE(:store = 'clickhouse', false)) AS json))
  FROM projects p JOIN organizations o ON o.id = p.organization_id AND o.deleted_at IS NULL JOIN organization_members m ON m.organization_id = o.id AND m.user_id = :userId
  LEFT JOIN dashboard_people d ON d.user_id = :userId CROSS JOIN LATERAL dashboard_best_environment(:userId, p.id) e
  WHERE p.deleted_at IS NULL ORDER BY p.id = d.preferences ->> 'currentProjectId' DESC NULLS LAST, p.created_at DESC LIMIT 1)) AS page
