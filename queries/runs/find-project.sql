-- Where a run is, for a person who can open its project.
SELECT json_strip_nulls(json_build_object('projectRef', p.external_ref, 'environment', CASE e.type WHEN 'DEVELOPMENT' THEN 'dev' WHEN 'STAGING' THEN 'staging' WHEN 'PREVIEW' THEN 'preview' ELSE 'prod' END, 'branch', e.branch_name)) AS place
FROM runs r JOIN environments e ON e.id = r.environment_id JOIN projects p ON p.id = e.project_id AND p.deleted_at IS NULL
JOIN organizations o ON o.id = p.organization_id AND o.deleted_at IS NULL
JOIN organization_members m ON m.organization_id = o.id AND m.user_id = :userId
WHERE r.id = :runId AND (e.member_id IS NULL OR e.member_id = m.id)
