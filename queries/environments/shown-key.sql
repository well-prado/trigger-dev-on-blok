-- The key of one environment of a project: the caller's own when a key called, else of the stage a member of the
-- organization asked for, which is its branches' too. A key gets itself back and never another: that of a deploy opens
-- less than the secret key.
SELECT root.id, CASE WHEN e.id IS NOT NULL THEN regexp_replace(CAST(:authorization AS text), '^Bearer +', '', 'i') END AS presented, root.api_key_sealed AS "sealedKey", 'tr_' || root.slug || '_sk_' AS "sessionPrefix", p.name, p.id AS "projectId", p.default_runtime AS "defaultRuntime",
  m.id IS NOT NULL AND wanted.branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM environments b WHERE b.parent_id = root.id AND b.branch_name = wanted.branch AND b.archived_at IS NULL) AS "noBranch"
FROM environments root
JOIN projects p ON p.id = root.project_id AND p.deleted_at IS NULL
JOIN organizations o ON o.id = p.organization_id AND o.deleted_at IS NULL
LEFT JOIN organization_members m ON m.organization_id = o.id AND m.user_id = :caller
CROSS JOIN LATERAL (SELECT CASE WHEN root.type = 'DEVELOPMENT' THEN NULLIF(git_branch(CAST(:branch AS text)), 'default') ELSE git_branch(CAST(:branch AS text)) END AS branch) wanted
LEFT JOIN environments e ON e.id = :caller
WHERE root.archived_at IS NULL AND root.parent_id IS NULL AND p.external_ref = :projectRef AND (
    root.id = COALESCE(e.parent_id, e.id)
    OR (m.id IS NOT NULL AND root.type = CASE :stage WHEN 'dev' THEN 'DEVELOPMENT' WHEN 'staging' THEN 'STAGING' WHEN 'preview' THEN 'PREVIEW' ELSE 'PRODUCTION' END
      AND (root.member_id IS NULL OR root.member_id = m.id))
  )
