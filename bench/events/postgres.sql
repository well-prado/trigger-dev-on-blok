-- As migrations/0008 and 0019 make them: a table a day, found by trace and by run. The rest is what each question below would need.
CREATE TABLE events (
  environment_id text NOT NULL, trace_id text NOT NULL, span_id text NOT NULL, parent_id text, run_id text NOT NULL, kind text NOT NULL, level text NOT NULL,
  message text NOT NULL, started_at timestamptz NOT NULL, duration_ns bigint NOT NULL, is_error boolean NOT NULL, properties json
) PARTITION BY RANGE (started_at);
SELECT format('CREATE TABLE events_%s PARTITION OF events FOR VALUES FROM (%L) TO (%L)', to_char(d, 'YYYYMMDD'), d, d + interval '1 day') FROM generate_series(timestamptz '2026-12-01Z', '2026-12-08Z', '1 day') d \gexec
CREATE INDEX ON events (trace_id, span_id);
CREATE INDEX ON events (run_id);
CREATE TABLE runs (environment_id text NOT NULL, run_id text PRIMARY KEY, task text NOT NULL, status text NOT NULL, created_at timestamptz NOT NULL, started_at timestamptz, finished_at timestamptz);
CREATE INDEX ON runs (environment_id, created_at);
CREATE INDEX ON events (environment_id, started_at);
CREATE INDEX ON events USING gin (to_tsvector('simple', message)) WHERE level <> 'TRACE';
