-- What stopping an action over many runs does, in the words its person approves, or why it cannot be done. Always one row.
SELECT CASE WHEN b.id IS NULL THEN 'Bulk action not found. Use list_bulk_actions to see those in this environment' WHEN b.status <> 'PENDING' THEN format('Bulk action %s is %s, so it cannot be aborted', b.id, lower(b.status)) END AS problem,
  format(E'Stop %s bulk action %s.\nNo new batch of runs starts after this. A batch already being processed may still finish.\n%s Abort does not undo anything.', lower(b.type), b.id,
    CASE b.type WHEN 'REPLAY' THEN 'New runs it already made are not cancelled and keep running.' ELSE 'Runs it already cancelled stay cancelled.' END) AS note,
  format('%s of %s runs are processed as of now.', b.succeeded + b.failed, b.total) AS count
FROM (VALUES (1)) one (n) LEFT JOIN bulk_actions b ON b.id = :id AND b.environment_id = :environmentId
