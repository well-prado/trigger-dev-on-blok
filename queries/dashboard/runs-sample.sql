-- The newest runs of a list with their data, to choose a column from.
SELECT COALESCE(json_agg(run_row(CAST(r AS runs), e, true) ORDER BY r.created_at DESC), '[]') AS runs
FROM environments e CROSS JOIN LATERAL (SELECT * FROM runs_asked(e.id, CAST(:asked AS jsonb)) ORDER BY created_at DESC LIMIT 10) r WHERE e.id = :environmentId
