-- The calls to models made with a prompt that the filters of the address choose, the newest first; `next` goes on after a page, of 25 or as many as `limit` says.
WITH q AS (
  SELECT s.since, s.until, asked_list(asked, 'versions') AS versions, asked_list(asked, 'models') AS models, asked_list(asked, 'operations') AS operations, asked_list(asked, 'providers') AS providers,
    regexp_match(asked ->> 'cursor', '^(\d{1,16})_(\w{1,64})$') AS edge,
    CASE WHEN asked ->> 'limit' ~ '^\d{1,2}$|^100$' THEN GREATEST(CAST(asked ->> 'limit' AS integer), 1) ELSE 25 END AS size
  FROM (SELECT CAST(:asked AS jsonb) AS asked) a, asked_since(CASE WHEN COALESCE(asked ->> 'period', asked ->> 'from', asked ->> 'to') IS NULL THEN asked || '{"period": "7d"}' ELSE asked END) s
), found AS (
  SELECT *, row_number() OVER (ORDER BY started_at DESC, span_id DESC) AS place FROM (
  SELECT l.* FROM q JOIN llm_calls l ON l.environment_id = :environmentId AND l.prompt_slug = :slug AND l.prompt_slug <> ''
  WHERE l.started_at BETWEEN q.since AND q.until AND (q.versions IS NULL OR CAST(l.prompt_version AS text) = ANY (q.versions)) AND (q.models IS NULL OR l.model = ANY (q.models))
    AND (q.operations IS NULL OR l.operation = ANY (q.operations)) AND (q.providers IS NULL OR l.system = ANY (q.providers))
    AND (q.edge IS NULL OR ROW(l.started_at, l.span_id) < ROW(to_timestamp(0) + CAST(q.edge[1] AS bigint) * interval '1 microsecond', q.edge[2]))
  ORDER BY l.started_at DESC, l.span_id DESC LIMIT (SELECT size + 1 FROM q)) newest
)
SELECT COALESCE(json_agg(json_build_object('run_id', run_id, 'span_id', span_id, 'operation_id', operation, 'task_identifier', task, 'response_model', model, 'prompt_version', prompt_version,
    'input_tokens', input_tokens, 'output_tokens', output_tokens, 'total_cost', cost, 'duration_ms', duration_ms, 'start_time', to_char(started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')) ORDER BY place) FILTER (WHERE place <= (SELECT size FROM q)), '[]') AS generations,
  json_strip_nulls(json_build_object('next', CASE WHEN count(*) > (SELECT size FROM q) THEN max(CAST(extract(epoch FROM started_at) * 1000000 AS bigint) || '_' || span_id) FILTER (WHERE place = (SELECT size FROM q)) END)) AS pagination
FROM found
