-- What a deployment must know of the environment of a key.
SELECT e.type FROM environments e WHERE e.id = :environmentId
