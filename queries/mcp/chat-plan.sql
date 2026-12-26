-- What starting a chat with an agent does, in the words its person approves, or why it cannot be done. Always one row.
SELECT mcp_chat_problem(:environmentId, :userId, :client, :agent, CAST(:chatId AS text)) AS problem, COALESCE(CAST(:chatId AS text), CAST(:newId AS text)) AS "chatId",
  format('Start a chat with agent %s. A run of it starts at once and waits for messages. Messages sent to the chat after this need no approval.', to_json(CAST(:agent AS text))) AS note
