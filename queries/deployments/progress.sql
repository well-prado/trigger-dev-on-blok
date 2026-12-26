-- Moves a build started elsewhere one step on. Always one row: whether it is there, and whether it moved.
WITH moved AS (
  UPDATE deployments SET status = CASE status WHEN 'PENDING' THEN 'INSTALLING' ELSE 'BUILDING' END, content_hash = COALESCE(CAST(:changes AS json) ->> 'contentHash', content_hash),
    runtime = COALESCE(CAST(:changes AS json) ->> 'runtime', runtime), git = COALESCE(CAST(:changes AS json) -> 'gitMeta', git)
  WHERE environment_id = :environmentId AND id = :id AND status IN ('PENDING', 'INSTALLING') RETURNING 1
)
SELECT EXISTS (SELECT 1 FROM deployments WHERE environment_id = :environmentId AND id = :id) AS found, EXISTS (SELECT 1 FROM moved) AS moved
