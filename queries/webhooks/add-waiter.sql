-- Makes a token that an event at an address completes.
SELECT (a).* FROM add_webhook_waiter(:environmentId, :named, :id, CAST(:asked AS json), :origin) a
