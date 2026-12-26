-- An address with all that is needed to sign an event for it and to read it.
SELECT e.id, is_active(e) AS "isActive", e.verifier, webhook_url(e, :origin) AS url, r.endpoint, r.endpoint -> 'sealed' AS sealed
FROM webhook_endpoints e CROSS JOIN LATERAL (SELECT webhook_to_receive(e.opaque_id, NULL) AS endpoint OFFSET 0) r WHERE e.environment_id = :environmentId AND e.id = :id
