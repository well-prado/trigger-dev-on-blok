-- The cloud took the sandbox and named it.
UPDATE sandboxes SET cloud_id = :cloudId WHERE name = :name AND state <> 'ended'
