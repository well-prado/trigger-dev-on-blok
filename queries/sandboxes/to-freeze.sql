-- A sandbox to freeze, if its run still waits for the same.
UPDATE sandboxes s SET state = 'freezing' FROM runs r
WHERE s.name = :name AND s.state IN ('starting', 'running', 'resuming', 'freezing') AND r.id = s.run_id AND r.snapshot_id = s.waits_in
RETURNING s.cloud_id AS id
