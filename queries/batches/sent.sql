-- A batch made in one call, as SDKs before 4.3 read it: the oldest want its runs, the others how many.
SELECT CAST(json_build_object('id', CAST(:id AS text), 'isCached', false, 'runCount', count(*), 'runs', json_agg(json_strip_nulls(json_build_object(
    'id', r.id, 'taskIdentifier', r.task, 'isCached', r.batch_id IS DISTINCT FROM :id, 'idempotencyKey', r.idempotency_key)) ORDER BY i.index)) AS text) AS answer,
  CAST(json_build_object('sub', CAST(:environmentId AS text), 'pub', true) AS text) AS claims,
  json_agg(r.id ORDER BY i.index) AS "runIds"
FROM batch_items i JOIN runs r ON r.id = i.run_id WHERE i.batch_id = :id
