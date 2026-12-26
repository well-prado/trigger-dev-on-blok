-- An address, how it is signed for, and whether its provider asks with GET whose it is.
SELECT e.id, e.declared_id AS "declaredId", COALESCE(e.verifier #>> '{config,scheme}', '') AS scheme, e.verifier -> 'getHandshake' IS NOT NULL AS "provesItself"
FROM webhook_endpoints e WHERE e.environment_id = :environmentId AND e.id = :id
