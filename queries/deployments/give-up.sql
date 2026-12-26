-- Ends the deployments nobody carried on in time.
UPDATE deployments SET status = 'TIMED_OUT', error = json_build_object('name', 'TimeoutError', 'message', CASE status
  WHEN 'DEPLOYING' THEN 'Indexing timed out' WHEN 'INSTALLING' THEN 'Installing dependencies timed out' ELSE 'Building timed out' END)
WHERE id IN (SELECT id FROM deployments WHERE due_at <= now() ORDER BY due_at LIMIT 500 FOR NO KEY UPDATE SKIP LOCKED)
