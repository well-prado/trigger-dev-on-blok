-- Keeps the secret of an address. The one before stays good for as long as a person chose, 7 days at most.
SELECT set_webhook_secret(:environmentId, :id, :sealed, :mark, LEAST(COALESCE(CAST(NULLIF(CAST(:previousSeconds AS text), '') AS integer), 0), 604800), NULL) AS said
