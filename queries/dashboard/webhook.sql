-- The page of an address. `captured` holds the secret its provider sent, sealed, until a person hides it.
SELECT webhook_page(e, CAST(:asked AS jsonb), :origin) AS page, e.id, iso(e.captured_at) AS "capturedAt",
  array_remove(ARRAY[CASE WHEN e.verifier -> 'secretCapture' IS NOT NULL AND e.captured_at IS NOT NULL THEN e.secret_sealed END], NULL) AS captured
FROM webhook_endpoints e WHERE e.environment_id = :environmentId AND e.id = :id
