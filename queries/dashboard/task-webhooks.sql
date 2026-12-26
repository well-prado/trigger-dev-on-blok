-- The addresses whose events a task gets, and what came to them.
SELECT task_webhooks(:environmentId, :task, CAST(:asked AS jsonb), :origin) AS shown
