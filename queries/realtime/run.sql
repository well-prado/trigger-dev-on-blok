-- What a follower of a run does not know yet. No row at all: the run is not there.
SELECT a.* FROM runs r
CROSS JOIN LATERAL (SELECT shape_seen(CAST(:live AS text), CAST(:handle AS text), CAST(:cursor AS text)) AS seen) s
CROSS JOIN LATERAL shape_answer(CASE WHEN changed_since(r.changed_in, s.seen) THEN ARRAY[r] ELSE ARRAY[]::runs[] END, s.seen, CAST(:offset AS text), 'run-' || r.id, CAST(:skipColumns AS text), CAST(:version AS text)) a
WHERE r.id = :id AND r.environment_id = :environmentId
