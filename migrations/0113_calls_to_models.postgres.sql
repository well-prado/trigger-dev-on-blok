-- What the calls to language models cost, read from the spans of the runs: the original keeps them in ClickHouse only. The screens of
-- prompts and models read them here, so they work without it; a copy goes to trigger_dev.llm_metrics_v1 for TRQL and the dashboards.
CREATE TABLE llm_calls (
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  span_id text NOT NULL,
  run_id text NOT NULL,
  task text NOT NULL,
  started_at timestamptz NOT NULL,
  duration_ms double precision NOT NULL,
  -- Who answered, and with which model.
  system text NOT NULL,
  model text NOT NULL,
  operation text NOT NULL,
  finish_reason text NOT NULL,
  prompt_slug text NOT NULL,
  prompt_version integer NOT NULL,
  input_tokens bigint NOT NULL,
  output_tokens bigint NOT NULL,
  total_tokens bigint NOT NULL,
  cached_tokens bigint NOT NULL,
  -- In dollars.
  cost double precision NOT NULL,
  cached_cost double precision NOT NULL,
  -- 0: the span does not say.
  first_chunk_ms double precision NOT NULL,
  tokens_per_second double precision NOT NULL,
  PRIMARY KEY (environment_id, span_id)
);
CREATE INDEX llm_calls_when ON llm_calls (environment_id, started_at DESC, span_id DESC);
CREATE INDEX llm_calls_prompt ON llm_calls (environment_id, prompt_slug, started_at DESC, span_id DESC) WHERE prompt_slug <> '';
-- How a model does for everyone, and what is past the time kept.
CREATE INDEX llm_calls_model ON llm_calls (model, started_at);
CREATE INDEX llm_calls_old ON llm_calls (started_at);

-- The table of trigger_dev each line is for.
ALTER TABLE run_metrics ADD COLUMN into_table text NOT NULL DEFAULT 'metrics_v1';
CREATE OR REPLACE FUNCTION take_run_metrics(most integer) RETURNS TABLE (into_table text, line text) LANGUAGE sql AS $$
  WITH gone AS (DELETE FROM run_metrics WHERE number IN (SELECT number FROM run_metrics ORDER BY number LIMIT most) RETURNING number, run_metrics.into_table, run_metrics.line)
  SELECT gone.into_table, gone.line FROM gone ORDER BY number
$$;

-- A time as ClickHouse reads it, from nanoseconds.
CREATE FUNCTION clickhouse_time(ns bigint) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT to_char(to_timestamp(ns / 1000000000) AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') || '.' || lpad(CAST(ns % 1000000000 AS text), 9, '0')
$$;

-- As before, and keeps the call each span with `llm` made. One sent twice counts once.
CREATE OR REPLACE FUNCTION store_run_events(rows json) RETURNS integer LANGUAGE sql AS $$
  WITH sent AS (
    SELECT e.*, r.environment_id, r.task, r.tags
    FROM json_to_recordset(rows) AS e ("traceId" text, "spanId" text, "parentId" text, "runId" text, kind text, level text, message text, "startedNs" bigint, "durationNs" bigint,
      "isPartial" boolean, "isError" boolean, attempt integer, properties json, style json, events json, llm jsonb)
    JOIN runs r ON r.id = e."runId" AND r.trace_id = e."traceId"
  ), stored AS (
    INSERT INTO run_events (environment_id, trace_id, span_id, parent_id, run_id, kind, level, message, started_ns, duration_ns, is_partial, is_error, attempt, properties, style, events)
    SELECT environment_id, "traceId", "spanId", "parentId", "runId", kind, level, message, "startedNs", "durationNs", "isPartial", "isError", attempt, properties, style, events FROM sent
    RETURNING 1
  ), called AS (
    INSERT INTO llm_calls (environment_id, span_id, run_id, task, started_at, duration_ms, system, model, operation, finish_reason, prompt_slug, prompt_version,
      input_tokens, output_tokens, total_tokens, cached_tokens, cost, cached_cost, first_chunk_ms, tokens_per_second)
    SELECT environment_id, "spanId", "runId", task, to_timestamp("startedNs" / 1e9), "durationNs" / 1e6, m.gen_ai_system, m.response_model, m.operation_id, m.finish_reason, m.prompt_slug, m.prompt_version,
      m.input_tokens, m.output_tokens, m.total_tokens, COALESCE(CAST(m.usage_details ->> 'input_cached_tokens' AS bigint), 0),
      m.total_cost, COALESCE(CAST(m.cost_details ->> 'input_cached_tokens' AS double precision), 0), m.ms_to_first_chunk, m.tokens_per_second
    FROM sent CROSS JOIN LATERAL jsonb_to_record(llm) AS m (gen_ai_system text, response_model text, operation_id text, finish_reason text, prompt_slug text, prompt_version integer,
      input_tokens bigint, output_tokens bigint, total_tokens bigint, usage_details jsonb, total_cost double precision, cost_details jsonb, ms_to_first_chunk double precision, tokens_per_second double precision)
    WHERE jsonb_typeof(llm) = 'object'
    ON CONFLICT DO NOTHING RETURNING environment_id, span_id
  ), copied AS (
    INSERT INTO run_metrics (into_table, line)
    SELECT 'llm_metrics_v1', CAST(s.llm || jsonb_build_object('organization_id', e.organization_id, 'project_id', e.project_id, 'environment_id', e.id, 'run_id', s."runId", 'task_identifier', s.task,
      'trace_id', s."traceId", 'span_id', s."spanId", 'start_time', clickhouse_time(s."startedNs"), 'duration', GREATEST(s."durationNs", 0),
      -- A tag `name:value` says something of every call of its run; what the call says of itself wins.
      'metadata', COALESCE((SELECT jsonb_object_agg(split_part(t, ':', 1), substr(t, strpos(t, ':') + 1)) FROM unnest(s.tags) t WHERE strpos(t, ':') > 1), '{}') || (s.llm -> 'metadata')) AS text)
    FROM called c JOIN sent s ON s.environment_id = c.environment_id AND s."spanId" = c.span_id AND jsonb_typeof(s.llm) = 'object' JOIN environments e ON e.id = c.environment_id
    WHERE analytics_alive()
  )
  SELECT CAST(count(*) AS integer) FROM stored
$$;

-- Drops the calls past the time kept, a year as in the original.
CREATE FUNCTION keep_llm_calls(most integer) RETURNS integer LANGUAGE sql AS $$
  WITH gone AS (
    DELETE FROM llm_calls WHERE (environment_id, span_id) IN (SELECT environment_id, span_id FROM llm_calls WHERE started_at < now() - interval '365 days' ORDER BY started_at LIMIT most) RETURNING 1
  )
  SELECT CAST(count(*) AS integer) FROM gone
$$;
