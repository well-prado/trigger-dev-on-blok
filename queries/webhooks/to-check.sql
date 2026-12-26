-- What an address says to a request that is no event: how it proves itself with GET, and the token for that.
SELECT is_active(e) AS "isActive", e.verifier -> 'getHandshake' AS handshake, COALESCE(CAST(e.verifier #>> '{response,rejectedStatus}' AS integer), 400) AS "rejectedStatus",
  array_remove(ARRAY[e.verify_token_sealed], NULL) AS sealed, e.id
FROM (SELECT) one LEFT JOIN webhook_endpoints e ON e.opaque_id = :opaqueId
