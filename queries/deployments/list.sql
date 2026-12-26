-- One page of the deployments of an environment, newest first. `query` holds the filters as the SDK sends them.
WITH asked AS (
  SELECT q ->> 'status' AS status, q ->> 'page[after]' AS after, GREATEST(5, COALESCE(CAST(q ->> 'page[size]' AS integer), 20)) AS size,
    CASE WHEN q ->> 'period' <> '' THEN now() - CAST(q ->> 'period' AS interval) WHEN q ->> 'from' ~ '^\d+$' THEN to_timestamp(CAST(q ->> 'from' AS bigint) / 1000.0) ELSE CAST(q ->> 'from' AS timestamptz) END AS since,
    -- Without a start, an end is ignored, as on the official server.
    CASE WHEN q ->> 'period' <> '' OR q ->> 'from' IS NULL THEN NULL WHEN q ->> 'to' ~ '^\d+$' THEN to_timestamp(CAST(q ->> 'to' AS bigint) / 1000.0) ELSE CAST(q ->> 'to' AS timestamptz) END AS until
  FROM (SELECT CAST(:query AS jsonb) AS q) given
), found AS (
  SELECT d AS one, d.id, row_number() OVER (ORDER BY d.created_at DESC, d.id DESC) AS place, a.size
  FROM asked a JOIN deployments d ON d.environment_id = :environmentId
  LEFT JOIN deployments last ON last.id = a.after AND last.environment_id = d.environment_id
  WHERE (a.status IS NULL OR d.status = a.status) AND (a.since IS NULL OR d.created_at >= a.since) AND (a.until IS NULL OR d.created_at <= a.until)
    AND (last.id IS NULL OR (d.created_at, d.id) < (last.created_at, last.id))
  ORDER BY place LIMIT (SELECT size + 1 FROM asked)
)
SELECT CAST(json_build_object('data', COALESCE(json_agg(deployment_listed(one) ORDER BY place) FILTER (WHERE place <= size), '[]'),
  'pagination', CASE WHEN count(*) > max(size) THEN json_build_object('next', max(id) FILTER (WHERE place = size)) ELSE json_build_object() END) AS text) AS page
FROM found
