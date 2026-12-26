-- How far a writer's upload to a stream came.
SELECT (a.answered).*, CAST(a.last AS text) AS last FROM ask_upload(:environmentId, :runId, :target, :name, COALESCE(CAST(:writer AS text), 'default'), :method = 'HEAD') a
