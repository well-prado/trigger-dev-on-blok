-- One event that came, with who got it.
SELECT CAST(delivery_shown(d, false) AS text) AS delivery FROM webhook_deliveries d WHERE d.environment_id = :environmentId AND d.id = :id
