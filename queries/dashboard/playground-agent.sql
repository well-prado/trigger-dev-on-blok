-- The chat with an agent; `token` opens the one going on.
SELECT playground_agent_page(:environmentId, :agent, :userId, CAST(:conversation AS text), CAST(:token AS text), CAST(:apiOrigin AS text)) AS page
