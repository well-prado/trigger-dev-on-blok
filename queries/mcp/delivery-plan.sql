-- What sending an event again does, in the words its person approves.
SELECT concat_ws(E'\n', format('Replay webhook delivery %s of endpoint %s, which came at %s, as a new delivery.', d.id, to_json(e.declared_id), iso(d.created_at)),
  CASE WHEN CAST(:targetId AS text) IS NULL THEN 'It goes to every subscriber the endpoint has now whose filter takes it.' ELSE format('It goes only to subscriber %s, whatever its filter says.', to_json(CAST(:targetId AS text))) END,
  'It starts real runs.') AS note
FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id WHERE d.environment_id = :environmentId AND d.id = :id
