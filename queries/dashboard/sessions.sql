-- One page of the sessions of an environment.
SELECT sessions_page(:environmentId, :userId, CAST(:asked AS jsonb)) AS page
