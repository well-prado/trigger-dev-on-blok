-- One address, by its id or the name the code gives it.
SELECT webhook_described(e, :origin) AS endpoint FROM webhook_endpoints e WHERE e.id = (find_webhook(:environmentId, :named)).id
