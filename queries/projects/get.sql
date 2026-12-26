-- One project a person can open.
SELECT p.id, p.external_ref AS "externalRef", p.name, p.slug,
  iso(p.created_at) AS "createdAt",
  NULL AS "defaultRegion",
  json_build_object('id', o.id, 'title', o.title, 'slug', o.slug, 'createdAt', iso(o.created_at)) AS organization, p.default_runtime AS "defaultRuntime"
FROM projects p
JOIN organizations o ON o.id = p.organization_id AND o.deleted_at IS NULL
JOIN organization_members m ON m.organization_id = o.id AND m.user_id = :userId
WHERE p.deleted_at IS NULL AND p.external_ref = :projectRef
