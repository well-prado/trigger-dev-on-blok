-- The questions people of an organization asked last, and whether an alert may watch one.
SELECT question_history(:organizationId) AS history, COALESCE(:store = 'clickhouse', false) AS "canWatch"
