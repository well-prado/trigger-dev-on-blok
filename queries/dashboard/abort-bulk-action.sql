-- Stops one that goes on, and what to say of it.
WITH stopped AS (UPDATE bulk_actions SET status = 'ABORTED', moved_at = now() WHERE id = :id AND environment_id = :environmentId AND status = 'PENDING' RETURNING 1)
SELECT CASE WHEN EXISTS (SELECT 1 FROM stopped) THEN json_build_object('message', 'Bulk action aborted', 'type', 'success') ELSE json_build_object('type', 'error', 'message', 'Failed to abort bulk action: ' ||
  CASE (SELECT status FROM bulk_actions WHERE id = :id AND environment_id = :environmentId) WHEN 'COMPLETED' THEN 'Bulk action group already completed: ' WHEN 'ABORTED' THEN 'Bulk action group already aborted: ' ELSE 'Bulk action not found: ' END || :id) END AS toast
