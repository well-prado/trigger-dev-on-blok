-- What a person talked about with an agent in the playground, the last first.
SELECT COALESCE(json_agg(json_build_object('id', c.id, 'chatId', c.chat_id, 'title', c.title, 'runId', c.run_id, 'runStatus', c.shown, 'createdAt', iso(c.created_at), 'updatedAt', iso(c.updated_at)) ORDER BY c.updated_at DESC), '[]') AS conversations
FROM (SELECT p.*, run_status(r) AS shown FROM playground_conversations p LEFT JOIN runs r ON r.id = p.run_id
  WHERE p.environment_id = :environmentId AND p.agent = :agent AND p.person_id = :userId ORDER BY p.updated_at DESC LIMIT LEAST(CAST(:limit AS integer), 10)) c
