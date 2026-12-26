-- Puts a branch away, when it is the person's to put away.
WITH e AS (SELECT e.* FROM environments e WHERE e.id = :environmentId AND e.archived_at IS NULL AND is_of_person(e.id, :userId)
  AND (e.type <> 'DEVELOPMENT' OR EXISTS (SELECT 1 FROM organization_members m WHERE m.id = e.member_id AND m.user_id = :userId))),
done AS (SELECT a.* FROM e CROSS JOIN LATERAL archive_branch(e.id) a WHERE e.parent_id IS NOT NULL)
SELECT CASE WHEN e.id IS NULL THEN 'Branch not found' WHEN e.parent_id IS NULL AND e.type = 'DEVELOPMENT' THEN 'The default development branch cannot be archived.' WHEN e.parent_id IS NULL THEN 'This isn''t a branch, and cannot be archived.' END AS problem,
  format('Branch "%s" archived', done.branch_name) AS said
FROM (SELECT 1) one LEFT JOIN e ON true LEFT JOIN done ON true
