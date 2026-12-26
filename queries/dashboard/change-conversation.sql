-- Makes, keeps or forgets a conversation of a person.
WITH made AS (
  INSERT INTO playground_conversations (environment_id, person_id, agent, chat_id) SELECT :environmentId, :userId, :agent, :chatId WHERE :intent = 'create' RETURNING id
), kept AS (
  UPDATE playground_conversations SET messages = COALESCE(CAST(:messages AS json), messages), last_event_id = COALESCE(NULLIF(:lastEventId, ''), last_event_id), updated_at = now(),
    title = CASE WHEN title = 'New conversation' THEN :title ELSE title END
  WHERE :intent = 'save' AND environment_id = :environmentId AND person_id = :userId AND chat_id = :chatId RETURNING id
), gone AS (
  DELETE FROM playground_conversations WHERE :intent = 'delete' AND environment_id = :environmentId AND person_id = :userId AND id = :id RETURNING id
)
SELECT id FROM made UNION ALL SELECT id FROM kept UNION ALL SELECT id FROM gone
