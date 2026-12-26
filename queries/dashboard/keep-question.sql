-- Keeps a question a person asked on the query page, for its history.
SELECT keep_question(:environmentId, :userId, CAST(:asked AS jsonb)) AS id
