-- One token of an environment.
SELECT token_shown(w, :origin, CAST(:scopes AS jsonb)) AS token FROM waitpoints w WHERE w.id = :id AND w.environment_id = :environmentId
