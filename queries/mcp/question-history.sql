-- The questions people of the organization asked last.
SELECT question_history(e.organization_id) AS history FROM environments e WHERE e.id = :environmentId
