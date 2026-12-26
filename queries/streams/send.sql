-- Sends a part to a run: its task reads it, or it ends the task's wait for one.
SELECT (a).* FROM send_to_run(:environmentId, :runId, :name, :body) a
