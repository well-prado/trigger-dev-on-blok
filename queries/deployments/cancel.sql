-- Stops a deployment that has not ended yet. Always one row: whether it is there, and whether it was stopped.
WITH stopped AS (
  UPDATE deployments SET status = 'CANCELED', canceled_reason = :reason
  WHERE environment_id = :environmentId AND id = :id AND ended_at IS NULL RETURNING 1
)
SELECT EXISTS (SELECT 1 FROM deployments WHERE environment_id = :environmentId AND id = :id) AS found, EXISTS (SELECT 1 FROM stopped) AS stopped
