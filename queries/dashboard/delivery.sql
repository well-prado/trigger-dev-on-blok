-- An event that came, as its page shows it, and what is written of it.
SELECT delivery_page(d) AS shown, CAST(d.event AS text) AS event FROM webhook_deliveries d WHERE d.environment_id = :environmentId AND d.id = :id
