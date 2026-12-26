-- What the current version of each project's production runs on, for every project of a person.
SELECT CAST(COALESCE(json_agg(json_build_object('organization', json_build_object('title', o.title, 'slug', o.slug),
  'project', json_build_object('name', p.name, 'slug', p.slug, 'externalRef', p.external_ref), 'environment', json_build_object('slug', e.slug),
  'deployment', CASE WHEN d.id IS NOT NULL THEN json_build_object('runtime', d.runtime, 'runtimeVersion', d.runtime_version,
    'nodeMajor', CASE WHEN d.runtime LIKE 'node%' THEN CAST(COALESCE((regexp_match(d.runtime_version, '^v?(\d+)'))[1], (regexp_match(d.runtime, '^node-(\d+)$'))[1]) AS integer) END,
    'deployedAt', iso(d.ended_at), 'shortCode', d.short_code) END) ORDER BY o.title, p.name), '[]') AS text) AS answer
FROM organization_members m JOIN organizations o ON o.id = m.organization_id AND o.deleted_at IS NULL
JOIN projects p ON p.organization_id = o.id AND p.deleted_at IS NULL JOIN environments e ON e.project_id = p.id AND e.type = 'PRODUCTION'
LEFT JOIN deployments d ON d.worker_id = e.current_worker_id
WHERE m.user_id = :userId
