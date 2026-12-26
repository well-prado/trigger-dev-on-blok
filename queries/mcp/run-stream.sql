-- The stream of a run an agent asks for and the names of those the run wrote, or why it cannot be read. No row when there is no such run.
SELECT r.id || '/' || CASE WHEN CAST(:direction AS text) = 'input' THEN '$trigger.input:' ELSE '' END || :key AS stream, r.finished_at IS NULL AS "isAwaitable",
  COALESCE((SELECT json_agg(k.key ORDER BY k.key) FROM (SELECT substr(s.id, length(r.id) + 2) AS key FROM streams s WHERE s.run_id = r.id) k WHERE NOT starts_with(k.key, '$trigger.')), '[]') AS keys,
  CASE WHEN COALESCE(:direction, 'output') NOT IN ('output', 'input') THEN 'direction is output or input' WHEN CAST(:key AS text) IS NULL AND :direction = 'input' THEN 'Pass the key to read an input stream. Leave it out with direction output to list the output streams of the run'
    WHEN starts_with(:key, '$trigger.') THEN 'Stream keys starting with $trigger. are reserved'
    WHEN :direction = 'input' AND :key IN ('chat-messages', 'chat-stop') THEN 'The input of a chat cannot be read here; open the run in the dashboard' END AS problem
FROM runs r WHERE r.id = :runId AND r.environment_id = :environmentId
