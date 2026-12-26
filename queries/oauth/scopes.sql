-- All that a person can agree to for an agent.
SELECT array_to_json(ARRAY(SELECT s.scope FROM oauth_scopes() s ORDER BY s.n)) AS scopes
