-- Ends a wait for an event.
SELECT (a).* FROM cancel_webhook_waiter(:environmentId, :id) a
