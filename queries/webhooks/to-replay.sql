-- An event that came, and its address as it is now.
SELECT json_build_object('id', e.id, 'declaredId', e.declared_id, 'source', e.source, 'metadata', e.metadata, 'targets', e.targets) AS endpoint,
  json_build_object('externalId', d.external_id, 'event', d.event, 'headers', d.headers, 'bodyHash', d.body_hash) AS delivery
FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id WHERE d.environment_id = :environmentId AND d.id = :id
