-- Where a caller may make and archive branches: under the root environment its key is for, or in a project of a person.
-- `person` is whose development environment it is; a key stands for its owner.
SELECT p.id AS "projectId", CASE WHEN e.id IS NULL THEN :caller ELSE owner.user_id END AS person,
  CASE WHEN e.id IS NOT NULL AND (e.parent_id IS NOT NULL OR e.type <> k.type)
    THEN CASE k.type WHEN 'DEVELOPMENT' THEN 'API keys must belong to the root Development environment.' ELSE 'API keys must belong to the parent Preview environment.' END END AS "wrongKey",
  k.type
FROM projects p
JOIN organizations o ON o.id = p.organization_id AND o.deleted_at IS NULL
CROSS JOIN (SELECT CASE CAST(:env AS text) WHEN 'development' THEN 'DEVELOPMENT' ELSE 'PREVIEW' END AS type) k
LEFT JOIN environments e ON e.id = :caller AND e.project_id = p.id
LEFT JOIN organization_members owner ON owner.id = e.member_id
WHERE p.external_ref = :projectRef AND p.deleted_at IS NULL
  AND (e.id IS NOT NULL OR EXISTS (SELECT 1 FROM organization_members m WHERE m.organization_id = o.id AND m.user_id = :caller))
