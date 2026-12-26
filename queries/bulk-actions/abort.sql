-- Stops one that goes on; what it was before, or no row when there is none.
WITH stopped AS (UPDATE bulk_actions SET status = 'ABORTED' WHERE id = :id AND environment_id = :environmentId AND status = 'PENDING' RETURNING 1)
SELECT status AS was FROM bulk_actions WHERE id = :id AND environment_id = :environmentId
