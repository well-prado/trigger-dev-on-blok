-- How an address is signed for: by a public key its provider has, or by a secret both share.
SELECT e.id, COALESCE(e.verifier #>> '{config,scheme}', '') AS scheme FROM webhook_endpoints e WHERE e.id = (find_webhook(:environmentId, :named)).id
