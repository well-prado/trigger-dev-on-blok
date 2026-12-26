-- What deleting a conversation of a person with an agent does, in the words they approve, or why it cannot be done. Always one row.
SELECT CASE WHEN c.id IS NULL THEN 'No playground conversation of yours has this chat id in this environment' END AS problem,
  format(E'Delete your playground conversation %s with agent %s, made at %s.\nThis cannot be undone. It goes from the playground''s list with its title and the messages saved with it.\nThe session behind it and its runs are kept.', to_json(c.title), to_json(c.agent), iso(c.created_at)) AS note,
  c.id, COALESCE(c.agent, '') AS agent
FROM (VALUES (1)) one (n) LEFT JOIN playground_conversations c ON c.environment_id = :environmentId AND c.person_id = :userId AND c.chat_id = :chatId
