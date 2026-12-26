-- The environment a call is about: the key's own (which may leave the project out), or the stage a member of the project
-- asked for, or a branch of it. Always one row.
WITH own AS (
  SELECT e.id, p.external_ref FROM environments e JOIN projects p ON p.id = e.project_id WHERE e.id = :caller
), project AS (
  SELECT p.id, m.id AS member_id
  FROM projects p
  JOIN organizations o ON o.id = p.organization_id AND o.deleted_at IS NULL
  JOIN organization_members m ON m.organization_id = o.id AND m.user_id = :caller
  WHERE p.external_ref = :projectRef AND p.deleted_at IS NULL
), wanted AS (
  SELECT CASE WHEN :stage = 'dev' THEN NULLIF(git_branch(CAST(:branch AS text)), 'default') ELSE git_branch(CAST(:branch AS text)) END AS branch
), found AS (
  SELECT id FROM own WHERE external_ref = COALESCE(:projectRef, external_ref)
  UNION ALL
  SELECT e.id FROM environments e JOIN project ON project.id = e.project_id CROSS JOIN wanted
  WHERE e.type = CASE :stage WHEN 'dev' THEN 'DEVELOPMENT' WHEN 'staging' THEN 'STAGING' WHEN 'preview' THEN 'PREVIEW' WHEN 'prod' THEN 'PRODUCTION' END
    AND e.branch_name IS NOT DISTINCT FROM wanted.branch AND e.archived_at IS NULL AND (e.member_id IS NULL OR e.member_id = project.member_id)
)
SELECT COALESCE(e.id, '') AS id, COALESCE(e.type, '') AS type, CASE e.type WHEN 'DEVELOPMENT' THEN 'dev' WHEN 'STAGING' THEN 'staging' WHEN 'PREVIEW' THEN 'preview' WHEN 'PRODUCTION' THEN 'prod' ELSE '' END AS stage,
  COALESCE(e.organization_id, '') AS "organizationId", e.branch_name AS "branchName", EXISTS (SELECT 1 FROM own) AND e.id IS NULL AS "wrongProject",
  CASE WHEN e.id IS NOT NULL THEN NULL WHEN NOT EXISTS (SELECT 1 FROM project) THEN 'Project not found' WHEN wanted.branch IS NOT NULL THEN 'Branch not found' ELSE 'Environment not found' END AS missing
FROM wanted
LEFT JOIN environments e ON e.id = (SELECT id FROM found)
