-- Ends a wait for an event at an address.
SELECT CAST(a.body AS json) ->> 'cancelled' AS cancelled FROM cancel_webhook_waiter(:environmentId, (SELECT w.id FROM webhook_waiters w WHERE w.id = :waiterId AND w.endpoint_id = :endpointId)) a
