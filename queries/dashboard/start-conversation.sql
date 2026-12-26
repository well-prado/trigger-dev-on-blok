-- Opens or renews the session of a conversation, with a run of its agent.
SELECT * FROM start_conversation(json_populate_record(CAST(NULL AS sessions), json_build_object('id', CAST(:id AS text), 'environment_id', CAST(:environmentId AS text), 'external_id', CAST(:chatId AS text), 'type', 'chat.agent',
  'task', CAST(:agent AS text), 'trigger_config', CAST(:triggerConfig AS json), 'run_options', CAST(:runOptions AS json))), :userId, :title, CAST(:clientData AS json), :token)
