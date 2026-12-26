-- Puts a branch away, and says so when there is none or it is put away already.
WITH named AS (
  SELECT b.id, b.archived_at FROM environments b
  LEFT JOIN organization_members m ON m.id = b.member_id
  WHERE b.project_id = :projectId AND b.type = :type AND b.parent_id IS NOT NULL AND b.branch_name = git_branch(:branch) AND (b.type <> 'DEVELOPMENT' OR m.user_id = :person)
), done AS (
  SELECT (archive_branch(n.id)).id FROM named n WHERE n.archived_at IS NULL
)
SELECT (SELECT id FROM done) AS id, git_branch(:branch) IS NULL AS invalid, NOT EXISTS (SELECT 1 FROM named) AS unknown
