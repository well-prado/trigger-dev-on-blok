-- The organizations a person is a member of.
SELECT o.id, o.title, o.slug, iso(o.created_at) AS "createdAt"
FROM organizations o
JOIN organization_members m ON m.organization_id = o.id AND m.user_id = :userId
WHERE o.deleted_at IS NULL
ORDER BY o.created_at
