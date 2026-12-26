-- A limit by its name, or how it is for one concurrency key.
SELECT CASE WHEN CAST(:key AS text) IS NULL THEN limit_message(q) ELSE key_message(q, :key) END AS found FROM find_limit(:environmentId, :name) q
