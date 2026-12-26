-- Waits up to five seconds for a run that was told to stop.
SELECT wait_until_stopped(:runId) AS stopped
