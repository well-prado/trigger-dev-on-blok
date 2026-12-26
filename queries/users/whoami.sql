-- A person as the CLI reads them: `project` only when they asked for one they can open.
SELECT json_strip_nulls(json_build_object(
  'userId', u.id,
  'email', u.email,
  'dashboardUrl', CAST(:appUrl AS text),
  'project', CASE WHEN o.id IS NOT NULL THEN json_build_object(
    'url', :appUrl || '/orgs/' || o.slug || '/projects/' || p.slug, 'name', p.name, 'orgTitle', o.title) END
)) AS me
FROM blok_auth_users u
LEFT JOIN projects p ON p.external_ref = :projectRef AND p.deleted_at IS NULL
  AND EXISTS (SELECT 1 FROM organization_members m WHERE m.organization_id = p.organization_id AND m.user_id = u.id)
LEFT JOIN organizations o ON o.id = p.organization_id AND o.deleted_at IS NULL
WHERE u.id = :userId
