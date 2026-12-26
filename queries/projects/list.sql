-- The projects a person can open, of one organization (its slug or id) or of all of them.
SELECT p.id, p.external_ref AS "externalRef", p.name, p.slug,
  iso(p.created_at) AS "createdAt",
  NULL AS "defaultRegion",
  json_build_object('id', o.id, 'title', o.title, 'slug', o.slug, 'createdAt', iso(o.created_at)) AS organization
FROM projects p
JOIN organizations o ON o.id = p.organization_id AND o.deleted_at IS NULL
JOIN organization_members m ON m.organization_id = o.id AND m.user_id = :userId
WHERE p.deleted_at IS NULL
  AND (CAST(:organization AS text) IS NULL OR o.slug = :organization OR o.id = :organization)
ORDER BY p.created_at
