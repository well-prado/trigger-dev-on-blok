-- What a finished run gave back; no row when it has not finished, or is not there.
SELECT CAST(run_result(r) AS text) AS result FROM runs r
WHERE r.id = :id AND r.environment_id = :environmentId AND run_result(r) IS NOT NULL
