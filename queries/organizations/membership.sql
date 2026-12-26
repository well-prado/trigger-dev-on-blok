-- The organization a person may add a project to, and whether it has room for one more.
SELECT o.id, m.id AS "memberId", o.max_projects AS "maxProjects",
  (SELECT count(*) FROM projects p WHERE p.organization_id = o.id AND p.deleted_at IS NULL) >= o.max_projects AS full
FROM organizations o
JOIN organization_members m ON m.organization_id = o.id AND m.user_id = :userId
WHERE o.deleted_at IS NULL AND (o.slug = :organization OR o.id = :organization)
