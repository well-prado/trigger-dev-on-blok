-- The cloud did not take the freeze: the runner goes on as it was.
UPDATE sandboxes SET state = 'running' WHERE name = :name AND state = 'freezing'
