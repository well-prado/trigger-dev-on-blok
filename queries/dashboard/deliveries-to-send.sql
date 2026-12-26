-- The last events that came to an address, to send one again; none when `one` is asked for.
SELECT CASE WHEN CAST(:one AS text) IS NULL THEN 'list' ELSE 'payload' END AS kind,
  CASE WHEN CAST(:one AS text) IS NULL THEN COALESCE(json_agg(json_build_object('friendlyId', d.id, 'status', upper(d.status), 'isTest', d.is_test, 'externalDeliveryId', d.external_id, 'createdAt', iso(d.created_at)) ORDER BY d.id DESC), '[]') END AS deliveries
FROM (SELECT * FROM webhook_deliveries x WHERE x.environment_id = :environmentId AND x.endpoint_id = :endpointId ORDER BY x.id DESC LIMIT 20) d
