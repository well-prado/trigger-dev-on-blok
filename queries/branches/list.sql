-- The branches of a project's preview environment or of a person's own development one. No row when it is no project of theirs.
SELECT json_strip_nulls(json_build_object('env', CASE k.type WHEN 'DEVELOPMENT' THEN 'development' END, 'branches', COALESCE((
  SELECT json_agg(json_build_object('id', b.id, 'name', b.branch_name, 'createdAt', iso(b.created_at), 'updatedAt', iso(b.created_at), 'git', b.git, 'isPaused', b.paused,
    'lastActivityAt', CASE k.type WHEN 'DEVELOPMENT' THEN iso(b.worker_seen_at) END,
    'isConnected', CASE k.type WHEN 'DEVELOPMENT' THEN COALESCE(b.worker_seen_at > now() - interval '25 seconds', false) END) ORDER BY b.created_at, b.id)
  FROM environments b WHERE b.project_id = p.id AND b.type = k.type AND b.parent_id IS NOT NULL AND b.archived_at IS NULL AND (b.member_id IS NULL OR b.member_id = m.id)), '[]'))) AS answer
FROM projects p
JOIN organizations o ON o.id = p.organization_id AND o.deleted_at IS NULL
JOIN organization_members m ON m.organization_id = o.id AND m.user_id = :userId
CROSS JOIN (SELECT CASE WHEN CAST(:env AS text) IN ('development', 'dev') THEN 'DEVELOPMENT' ELSE 'PREVIEW' END AS type) k
WHERE p.external_ref = :projectRef AND p.deleted_at IS NULL
