-- The projects a person can open, of one organization (its slug) or of all of them, whose name, slug or ref has a text.
SELECT p.external_ref AS "projectRef", p.name, p.slug, iso(p.created_at) AS "createdAt", json_build_object('id', o.id, 'title', o.title, 'slug', o.slug) AS organization
FROM projects p
JOIN organizations o ON o.id = p.organization_id AND o.deleted_at IS NULL AND mcp_refusal(o.id, :caller) IS NULL
JOIN organization_members m ON m.organization_id = o.id AND m.user_id = :userId
WHERE p.deleted_at IS NULL AND (CAST(:organization AS text) IS NULL OR o.slug = :organization)
  AND (CAST(:search AS text) IS NULL OR EXISTS (SELECT FROM unnest(ARRAY[p.name, p.slug, p.external_ref]) said WHERE strpos(lower(said), lower(:search)) > 0))
ORDER BY p.created_at
