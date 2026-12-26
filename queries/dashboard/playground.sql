-- The agents of the version that runs now, and where and with what they may run.
SELECT playground_page(e) AS page FROM environments e WHERE e.id = :environmentId
