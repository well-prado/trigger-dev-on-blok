-- Starts the chat a person approved.
SELECT problem, session_id AS "sessionId", run_id AS "runId" FROM start_mcp_chat(json_populate_record(CAST(NULL AS sessions), json_build_object('id', CAST(:id AS text), 'environment_id', CAST(:environmentId AS text),
  'external_id', CAST(:chatId AS text), 'type', 'chat.agent', 'task', CAST(:agent AS text), 'trigger_config', CAST(:triggerConfig AS json), 'run_options', CAST(:runOptions AS json), 'tags', CAST('[]' AS json))),
  :userId, :client, CAST(:clientData AS json))
