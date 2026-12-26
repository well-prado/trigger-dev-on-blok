-- Makes a session with its first run, or finds the one with that name.
SELECT (a).* FROM open_session(json_populate_record(CAST(NULL AS sessions), json_build_object('id', CAST(:id AS text), 'environment_id', CAST(:environmentId AS text),
  'external_id', CAST(:externalId AS text), 'type', CAST(:type AS text), 'task', CAST(:task AS text), 'trigger_config', CAST(:triggerConfig AS json), 'run_options', CAST(:runOptions AS json),
  'tags', CAST(:tags AS json), 'metadata', CAST(:metadata AS json), 'expires_at', read_date(CAST(:expiresAt AS text)))), :token) a
