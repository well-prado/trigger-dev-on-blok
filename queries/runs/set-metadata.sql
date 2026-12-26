UPDATE runs r SET first_metadata = COALESCE(r.first_metadata, json_build_object('data', r.metadata, 'type', r.metadata_type)), metadata = c.metadata, metadata_type = 'application/json', updated_at = now()
FROM jsonb_to_recordset(CAST(:changed AS jsonb)) AS c (id text, metadata text)
WHERE r.id = c.id AND r.environment_id = :environmentId
RETURNING r.id
