-- The runs a list already shows as they are now, and how many came since it was read.
SELECT COALESCE((SELECT json_agg(run_row(CAST(r AS runs), e, false) ORDER BY r.created_at DESC) FROM runs r WHERE r.environment_id = e.id AND r.id = ANY (string_to_array(a.asked ->> 'runIds', ','))), '[]') AS runs,
  CASE WHEN a.asked ->> 'includeNewRuns' = 'true' AND a.asked ->> 'since' ~ '^\d{1,15}$' THEN (
    SELECT count(*) FROM (SELECT FROM runs_asked(e.id, a.asked - 'cursor' - 'direction') r WHERE r.created_at >= to_timestamp((CAST(a.asked ->> 'since' AS bigint) + 1) / 1000.0) LIMIT 100) n) END AS count,
  CASE WHEN a.asked ->> 'includeNewRuns' = 'true' AND a.asked ->> 'since' ~ '^\d{1,15}$' THEN CAST(a.asked ->> 'since' AS bigint) END AS since
FROM environments e CROSS JOIN (SELECT CAST(:asked AS jsonb) AS asked) a WHERE e.id = :environmentId
