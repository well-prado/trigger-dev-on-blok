-- The environments of a project that a person can see: the shared ones and their own development one.
SELECT e.id, e.slug, e.type, e.type IN ('DEVELOPMENT', 'PREVIEW') AS "isBranchableEnvironment",
  e.branch_name AS "branchName", e.paused
FROM environments e
JOIN projects p ON p.id = e.project_id AND p.deleted_at IS NULL
JOIN organization_members m ON m.organization_id = p.organization_id AND m.user_id = :userId
WHERE p.external_ref = :projectRef AND e.archived_at IS NULL
  AND (e.member_id IS NULL OR e.member_id = m.id)
ORDER BY array_position(ARRAY['DEVELOPMENT', 'STAGING', 'PREVIEW', 'PRODUCTION'], e.type), e.created_at
