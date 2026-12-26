-- A sandbox nobody waits for.
SELECT cloud_id AS id FROM sandboxes WHERE name = :name AND state = 'removing'
