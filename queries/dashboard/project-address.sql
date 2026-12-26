-- The address of a project by its reference or its name, for the links of the CLI and the docs, and what comes after it.
SELECT environment_path(e.id) || CASE split_part(COALESCE(:rest, ''), '/', 1) WHEN '' THEN '' WHEN 'environment-variables' THEN '/environment-variables' WHEN 'apikeys' THEN '/apikeys' WHEN 'concurrency' THEN '/concurrency' WHEN 'settings' THEN '/settings/general'
    WHEN 'test' THEN '/test' WHEN 'runs' THEN '/' || :rest WHEN 'deployments' THEN '/' || :rest ELSE '' END AS path
FROM projects p JOIN organizations o ON o.id = p.organization_id AND o.deleted_at IS NULL JOIN organization_members m ON m.organization_id = o.id AND m.user_id = :userId
CROSS JOIN LATERAL dashboard_best_environment(:userId, p.id) e WHERE p.deleted_at IS NULL AND (p.external_ref = :project OR p.slug = :project) AND o.slug = COALESCE(:organization, o.slug)
UNION ALL
SELECT COALESCE((SELECT environment_path(e.id) FROM projects p LEFT JOIN dashboard_people d ON d.user_id = :userId CROSS JOIN LATERAL dashboard_best_environment(:userId, p.id) e
    WHERE p.organization_id = o.id AND p.deleted_at IS NULL ORDER BY p.id = d.preferences ->> 'currentProjectId' DESC NULLS LAST, p.name LIMIT 1), format('/orgs/%s/projects/new', o.slug))
FROM organizations o JOIN organization_members m ON m.organization_id = o.id AND m.user_id = :userId WHERE o.deleted_at IS NULL AND CAST(:project AS text) IS NULL AND o.slug = :organization
