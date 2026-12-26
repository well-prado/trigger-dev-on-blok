-- The commit that the code of a run was deployed from, as its deployment told it; no row when it told none.
SELECT CAST(present_members(json_build_object('runId', r.id, 'version', d.version, 'sha', d.git ->> 'commitSha', 'dirty', COALESCE(CAST(d.git ->> 'dirty' AS boolean), false), 'shortCode', d.short_code,
  'deployedAt', CASE WHEN d.status = 'DEPLOYED' THEN iso(d.ended_at) END,
  'git', (SELECT json_object_agg(key, value) FROM json_each(d.git) WHERE key IN ('source', 'commitMessage', 'commitAuthorName', 'commitRef', 'remoteUrl', 'ghUsername', 'pullRequestNumber', 'pullRequestTitle', 'pullRequestState')))) AS text) AS commit
FROM runs r JOIN deployments d ON d.environment_id = r.environment_id AND d.version = COALESCE((SELECT version FROM workers WHERE id = r.worker_id), r.locked_version)
WHERE r.id = :runId AND r.environment_id = :environmentId AND d.git ->> 'commitSha' IS NOT NULL
