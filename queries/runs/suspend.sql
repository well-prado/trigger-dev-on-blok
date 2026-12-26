-- The runner of a run was saved, unless the run went on in the meantime: then `discarded` says why the copy is of no use. Without a checkpoint nothing changes.
SELECT CASE WHEN s.problem IS NULL THEN json_build_object('ok', true) ELSE json_build_object('ok', true, 'discarded', json_build_object('error', s.problem)) END AS answer
FROM runs r CROSS JOIN LATERAL (SELECT CASE WHEN CAST(:checkpoint AS json) IS NOT NULL THEN suspend_run(r.id, :snapshotId, CAST(:checkpoint AS json)) END AS problem) s
WHERE r.id = :id AND may_run(:caller, r.environment_id, :said)
