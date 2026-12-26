-- Keeps the secret of an address. A new one we made is shown.
SELECT set_webhook_secret(:environmentId, :named, :sealed, :mark, COALESCE(CAST(:previousSeconds AS integer), 0), CAST(:secret AS text)) AS said
