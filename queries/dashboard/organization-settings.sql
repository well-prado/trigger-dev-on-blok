-- The settings of an organization, and the version of its projects in production.
SELECT json_build_object('organization', json_build_object('id', o.id, 'slug', o.slug, 'title', o.title, 'avatar', a.avatar, 'onboardingData', NULL, 'companyUrl', COALESCE(o.company_url, ''),
    'lastIconHex', COALESCE(a.avatar ->> 'hex', a.avatar ->> 'lastIconHex', '#6366F1')), 'canManageOrganization', m.rights <> 'developer') AS page,
  json_build_object('organizationSlug', o.slug, 'projects', COALESCE((
    SELECT json_agg(json_build_object('name', p.name, 'ref', p.external_ref, 'slug', p.slug, 'environmentSlug', e.slug, 'deployment', (
      SELECT json_build_object('runtime', d.runtime, 'runtimeVersion', d.runtime_version, 'deployedAt', iso(d.ended_at), 'shortCode', d.short_code) FROM deployments d WHERE d.worker_id = e.current_worker_id ORDER BY d.created_at DESC LIMIT 1)) ORDER BY p.name)
    FROM projects p JOIN environments e ON e.project_id = p.id AND e.type = 'PRODUCTION' WHERE p.organization_id = o.id AND p.deleted_at IS NULL), '[]')) AS projects
FROM organizations o JOIN organization_members m ON m.organization_id = o.id AND m.user_id = :userId
CROSS JOIN LATERAL (SELECT COALESCE((SELECT avatar FROM dashboard_organizations WHERE organization_id = o.id), '{"type": "letters", "hex": "#6366F1"}') AS avatar) a
WHERE o.id = :organizationId
