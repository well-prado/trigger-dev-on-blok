-- Starts no more runs, or starts them again.
UPDATE environments SET paused = :paused WHERE id = :environmentId RETURNING paused
