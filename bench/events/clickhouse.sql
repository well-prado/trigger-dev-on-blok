-- The columns of run_events and the part of runs that metrics read, ordered as the original orders task_events_v2 and task_runs_v2.
CREATE TABLE events (
  environment_id LowCardinality(String), trace_id String, span_id String, parent_id String, run_id String, kind LowCardinality(String), level LowCardinality(String),
  message String, started_at DateTime64(9, 'UTC'), duration_ns UInt64, is_error Bool, properties JSON(tokens UInt32, model LowCardinality(String)),
  INDEX by_trace trace_id TYPE bloom_filter(0.001) GRANULARITY 1, INDEX words message TYPE tokenbf_v1(32768, 3, 0) GRANULARITY 1
) ENGINE = MergeTree PARTITION BY toDate(started_at) ORDER BY (environment_id, toUnixTimestamp(started_at), trace_id);
CREATE TABLE runs (
  environment_id LowCardinality(String), run_id String, task LowCardinality(String), status LowCardinality(String), created_at DateTime64(3, 'UTC'), started_at DateTime64(3, 'UTC'), finished_at DateTime64(3, 'UTC')
) ENGINE = MergeTree PARTITION BY toYYYYMM(created_at) ORDER BY (environment_id, created_at, run_id);
