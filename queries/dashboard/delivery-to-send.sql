-- An event that came to an address, to send it again.
SELECT CAST(d.event AS text) AS event, d.headers, e.verifier FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id WHERE d.environment_id = :environmentId AND d.endpoint_id = :endpointId AND d.id = :id
