-- Slack's address: its own, or another that speaks its API, for tests.
SELECT rtrim(COALESCE(NULLIF(CAST(:address AS text), ''), 'https://slack.com'), '/') AS url
