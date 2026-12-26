-- Adds items to the windows of a task, and starts the runs of those that are full.
SELECT CAST(add_to_buffer(:environmentId, :task, CAST(:items AS jsonb), CAST(:maxItems AS integer), CAST(:delayMs AS integer)) AS text) AS added
