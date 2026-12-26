-- One page of the sessions of an environment, newest first, and the agents to choose from.
SELECT p.page -> 'sessions' AS sessions, p.page -> 'pagination' AS pagination, p.page -> 'possibleTasks' AS agents
FROM (SELECT sessions_page(:environmentId, :userId, CAST(:asked AS jsonb), LEAST(CAST(:size AS integer), 50)) AS page) p
