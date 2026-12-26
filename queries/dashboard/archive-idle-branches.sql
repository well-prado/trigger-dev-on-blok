-- Archives the branches whose time came, 100 at a time.
SELECT count(archive_branch(b.id)) AS archived FROM (
  SELECT b.id FROM environments r JOIN environments b ON b.parent_id = r.id AND b.archived_at IS NULL
  WHERE r.archive_after_days IS NOT NULL AND branch_archiving(b, r.archive_after_days, r.never_archived) ->> 'status' = 'ready' LIMIT 100
) b
