-- An executing run waits for a waitpoint; no row when the environment has no such run executing, or no such waitpoint.
SELECT p.id FROM waitpoints p JOIN runs r ON r.id = :runId AND r.environment_id = p.environment_id
WHERE p.id = :id AND p.environment_id = :environmentId AND block_run(r.id, p.id)
