-- What a follower of a batch does not know yet of its runs. No row at all: the batch is not there.
SELECT a.* FROM batches b
CROSS JOIN LATERAL (SELECT shape_seen(CAST(:live AS text), CAST(:handle AS text), CAST(:cursor AS text)) AS seen) s
CROSS JOIN LATERAL (SELECT ARRAY(SELECT r FROM runs r WHERE r.batch_id = b.id AND changed_since(r.changed_in, s.seen)) AS rows) f
CROSS JOIN LATERAL shape_answer(f.rows, s.seen, CAST(:offset AS text), COALESCE(CAST(:handle AS text), 'batch_' || b.id || '_' || new_id('')), CAST(:skipColumns AS text), CAST(:version AS text)) a
WHERE b.id = :id AND b.environment_id = :environmentId
