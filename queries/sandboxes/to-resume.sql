-- A sandbox to resume, and what its runner reads when it is back.
SELECT cloud_id AS id, json_build_object('metadata', sandbox_metadata(s)) AS body FROM sandboxes s WHERE name = :name AND state = 'resuming'
