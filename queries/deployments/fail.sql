-- Ends a deployment that has not ended yet; its first error stays.
UPDATE deployments SET status = 'FAILED', error = CAST(:error AS json)
WHERE environment_id = :environmentId AND id = :id AND ended_at IS NULL
