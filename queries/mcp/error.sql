-- An error with the runs that failed with it, the newest first. No row when nothing failed that way.
SELECT g.error, r.page -> 'runs' AS runs, r.page -> 'pagination' AS pagination
FROM (SELECT error_group_details(:environmentId, :errorId, CAST(:task AS text)) AS error) g
CROSS JOIN LATERAL (SELECT runs_page(:environmentId, CAST(:asked AS jsonb) || jsonb_build_object('errorId', CAST(:errorId AS text), 'tasks', g.error ->> 'taskIdentifier'), CAST(:size AS integer)) AS page) r
WHERE g.error IS NOT NULL
