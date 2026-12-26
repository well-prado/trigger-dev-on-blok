-- The keys page; only the last four characters of the root key get here.
SELECT api_keys_page(:environmentId, COALESCE(CAST(:asked AS jsonb) ->> 'showRevoked', '') = 'true', right(:plaintext, 4), COALESCE(lower(:privateIps) IN ('true', '1'), false)) AS page
