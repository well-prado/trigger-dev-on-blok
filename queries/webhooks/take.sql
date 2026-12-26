-- Keeps what came to an address and starts what it is for. Gives the answer for the provider.
SELECT (a).* FROM take_webhook(CAST(:endpointId AS text), CAST(:came AS json), CAST(:sealed AS json) ->> 'ciphertext') a
