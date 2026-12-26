-- The tables of the original's ClickHouse (4.9.10), as its migrations leave them, for everything TRQL reads.
CREATE DATABASE IF NOT EXISTS trigger_dev
;

CREATE TABLE IF NOT EXISTS trigger_dev.task_runs_v2
(
    `environment_id` String,
    `organization_id` String,
    `project_id` String,
    `run_id` String,
    `environment_type` LowCardinality(String),
    `friendly_id` String,
    `attempt` UInt8 DEFAULT 1,
    `engine` LowCardinality(String),
    `status` LowCardinality(String),
    `task_identifier` String,
    `queue` String,
    `schedule_id` String,
    `batch_id` String,
    `root_run_id` String,
    `parent_run_id` String,
    `depth` UInt8 DEFAULT 0,
    `span_id` String,
    `trace_id` String,
    `idempotency_key` String,
    `created_at` DateTime64(3),
    `queue_timestamp` Nullable(DateTime64(3)),
    `updated_at` DateTime64(3),
    `started_at` Nullable(DateTime64(3)),
    `executed_at` Nullable(DateTime64(3)),
    `completed_at` Nullable(DateTime64(3)),
    `delay_until` Nullable(DateTime64(3)),
    `queued_at` Nullable(DateTime64(3)),
    `expired_at` Nullable(DateTime64(3)),
    `expiration_ttl` String,
    `usage_duration_ms` UInt32 DEFAULT 0,
    `cost_in_cents` Float64 DEFAULT 0,
    `base_cost_in_cents` Float64 DEFAULT 0,
    `output` JSON,
    `error` JSON(max_dynamic_paths = 64),
    `tags` Array(String) CODEC(ZSTD(1)),
    `task_version` String CODEC(LZ4),
    `sdk_version` String CODEC(LZ4),
    `cli_version` String CODEC(LZ4),
    `machine_preset` LowCardinality(String) CODEC(LZ4),
    `is_test` UInt8 DEFAULT 0,
    `_version` UInt64,
    `_is_deleted` UInt8 DEFAULT 0,
    `concurrency_key` String DEFAULT '',
    `bulk_action_group_ids` Array(String) DEFAULT [],
    `worker_queue` String DEFAULT '',
    `max_duration_in_seconds` Nullable(UInt32) DEFAULT NULL,
    `idempotency_key_user` String DEFAULT '',
    `idempotency_key_scope` String DEFAULT '',
    `output_text` String MATERIALIZED if(toJSONString(output) = '{}', '', if(length(JSONExtractRaw(toJSONString(output), 'data')) > 0, JSONExtractRaw(toJSONString(output), 'data'), toJSONString(output))),
    `error_text` String MATERIALIZED if(toJSONString(error) = '{}', '', if(length(JSONExtractRaw(toJSONString(error), 'data')) > 0, JSONExtractRaw(toJSONString(error), 'data'), toJSONString(error))),
    `error_fingerprint` String DEFAULT '',
    `trigger_source` LowCardinality(String) DEFAULT '',
    `root_trigger_source` LowCardinality(String) DEFAULT '',
    `is_warm_start` Nullable(UInt8) DEFAULT NULL,
    `task_kind` LowCardinality(String) DEFAULT '',
    `region` String DEFAULT '',
    `plan_type` LowCardinality(String) DEFAULT '',
    `external_deployment_id` String DEFAULT '',
    `worker_cell` LowCardinality(String) DEFAULT '',
    `worker_lane` LowCardinality(String) DEFAULT '',
    `buffer_item_count` UInt32 DEFAULT 0,
    `buffer_key` String DEFAULT '',
    `replayed_from_friendly_id` String DEFAULT '',
    INDEX idx_tags tags TYPE tokenbf_v1(32768, 3, 0) GRANULARITY 4,
    INDEX idx_output_text output_text TYPE ngrambf_v1(3, 131072, 3, 0) GRANULARITY 4,
    INDEX idx_error_text error_text TYPE ngrambf_v1(3, 131072, 3, 0) GRANULARITY 4,
    INDEX idx_error_fingerprint error_fingerprint TYPE bloom_filter GRANULARITY 4,
    INDEX idx_completed_at completed_at TYPE minmax GRANULARITY 1
)
ENGINE = ReplacingMergeTree(_version, _is_deleted)
PARTITION BY toYYYYMM(created_at)
ORDER BY (organization_id, project_id, environment_id, created_at, run_id)
SETTINGS index_granularity = 8192
;

CREATE TABLE IF NOT EXISTS trigger_dev.errors_v1
(
    `organization_id` String,
    `project_id` String,
    `environment_id` String,
    `task_identifier` String,
    `error_fingerprint` String,
    `error_type` String,
    `error_message` String,
    `sample_stack_trace` String,
    `last_seen_date` SimpleAggregateFunction(max, DateTime),
    `first_seen` SimpleAggregateFunction(min, DateTime64(3)),
    `last_seen` SimpleAggregateFunction(max, DateTime64(3)),
    `occurrence_count` AggregateFunction(sum, UInt64),
    `affected_task_versions` AggregateFunction(uniq, String),
    `sample_run_id` AggregateFunction(any, String),
    `sample_friendly_id` AggregateFunction(any, String),
    `status_distribution` AggregateFunction(1, sumMap, Array(String), Array(UInt64))
)
ENGINE = AggregatingMergeTree
ORDER BY (organization_id, project_id, environment_id, task_identifier, error_fingerprint)
TTL last_seen_date + toIntervalDay(90)
SETTINGS index_granularity = 8192
;

CREATE MATERIALIZED VIEW IF NOT EXISTS trigger_dev.errors_mv_v1 TO trigger_dev.errors_v1
(
    `organization_id` String,
    `project_id` String,
    `environment_id` String,
    `task_identifier` String,
    `error_fingerprint` String,
    `error_type` String,
    `error_message` String,
    `sample_stack_trace` String,
    `last_seen_date` DateTime,
    `first_seen` DateTime64(3),
    `last_seen` DateTime64(3),
    `occurrence_count` AggregateFunction(sum, UInt64),
    `affected_task_versions` AggregateFunction(uniq, String),
    `sample_run_id` AggregateFunction(any, String),
    `sample_friendly_id` AggregateFunction(any, String),
    `status_distribution` AggregateFunction(1, sumMap, Array(String), Array(UInt64))
)
AS SELECT
    organization_id,
    project_id,
    environment_id,
    task_identifier,
    error_fingerprint,
    any(coalesce(nullIf(toString(error.data.name), ''), nullIf(toString(error.data.code), ''), 'Error')) AS error_type,
    any(coalesce(nullIf(substring(toString(error.data.message), 1, 500), ''), nullIf(toString(error.data.name), ''), nullIf(substring(toString(error.data.raw), 1, 500), ''), 'Unknown error')) AS error_message,
    any(coalesce(substring(toString(error.data.stackTrace), 1, 2000), '')) AS sample_stack_trace,
    toDateTime(max(coalesce(completed_at, created_at))) AS last_seen_date,
    min(coalesce(completed_at, created_at)) AS first_seen,
    max(coalesce(completed_at, created_at)) AS last_seen,
    sumState(toUInt64(1)) AS occurrence_count,
    uniqState(task_version) AS affected_task_versions,
    anyState(run_id) AS sample_run_id,
    anyState(friendly_id) AS sample_friendly_id,
    sumMapState([status], [toUInt64(1)]) AS status_distribution
FROM trigger_dev.task_runs_v2
WHERE (error_fingerprint != '') AND (status IN ('SYSTEM_FAILURE', 'CRASHED', 'INTERRUPTED', 'COMPLETED_WITH_ERRORS', 'TIMED_OUT')) AND (_is_deleted = 0)
GROUP BY
    organization_id,
    project_id,
    environment_id,
    task_identifier,
    error_fingerprint
;

CREATE TABLE IF NOT EXISTS trigger_dev.error_occurrences_v1
(
    `organization_id` String,
    `project_id` String,
    `environment_id` String,
    `task_identifier` String,
    `error_fingerprint` String,
    `task_version` String,
    `minute` DateTime,
    `error_type` String,
    `error_message` String,
    `stack_trace` String,
    `count` UInt64,
    INDEX idx_error_type_search lower(error_type) TYPE ngrambf_v1(3, 32768, 2, 0) GRANULARITY 1,
    INDEX idx_error_message_search lower(error_message) TYPE ngrambf_v1(3, 32768, 2, 0) GRANULARITY 1
)
ENGINE = SummingMergeTree(count)
PARTITION BY toDate(minute)
ORDER BY (organization_id, project_id, environment_id, task_identifier, error_fingerprint, task_version, minute)
TTL minute + toIntervalDay(90)
SETTINGS index_granularity = 8192
;

CREATE MATERIALIZED VIEW IF NOT EXISTS trigger_dev.error_occurrences_mv_v1 TO trigger_dev.error_occurrences_v1
(
    `organization_id` String,
    `project_id` String,
    `environment_id` String,
    `task_identifier` String,
    `error_fingerprint` String,
    `task_version` String,
    `minute` DateTime,
    `error_type` String,
    `error_message` String,
    `stack_trace` String,
    `count` UInt64
)
AS SELECT
    organization_id,
    project_id,
    environment_id,
    task_identifier,
    error_fingerprint,
    task_version,
    toStartOfMinute(coalesce(completed_at, created_at)) AS minute,
    any(coalesce(nullIf(toString(error.data.name), ''), nullIf(toString(error.data.code), ''), 'Error')) AS error_type,
    any(coalesce(nullIf(substring(toString(error.data.message), 1, 500), ''), nullIf(toString(error.data.name), ''), nullIf(substring(toString(error.data.raw), 1, 500), ''), 'Unknown error')) AS error_message,
    any(coalesce(substring(toString(error.data.stackTrace), 1, 2000), '')) AS stack_trace,
    count() AS count
FROM trigger_dev.task_runs_v2
WHERE (error_fingerprint != '') AND (status IN ('SYSTEM_FAILURE', 'CRASHED', 'INTERRUPTED', 'COMPLETED_WITH_ERRORS', 'TIMED_OUT')) AND (_is_deleted = 0)
GROUP BY
    organization_id,
    project_id,
    environment_id,
    task_identifier,
    error_fingerprint,
    task_version,
    minute
;

CREATE TABLE IF NOT EXISTS trigger_dev.metrics_v1
(
    `organization_id` LowCardinality(String),
    `project_id` LowCardinality(String),
    `environment_id` String CODEC(ZSTD(1)),
    `metric_name` LowCardinality(String),
    `metric_type` LowCardinality(String),
    `metric_subject` String CODEC(ZSTD(1)),
    `bucket_start` DateTime CODEC(Delta(4), ZSTD(1)),
    `value` Float64 DEFAULT 0 CODEC(ZSTD(1)),
    `attributes` JSON(max_dynamic_paths = 8, `disk.io.direction` LowCardinality(String), `network.io.direction` LowCardinality(String), `process.cpu.state` LowCardinality(String), `system.cpu.logical_number` String, `system.cpu.state` LowCardinality(String), `system.device` String, `system.filesystem.mode` LowCardinality(String), `system.filesystem.mountpoint` String, `system.filesystem.state` LowCardinality(String), `system.filesystem.type` LowCardinality(String), `system.memory.state` LowCardinality(String), `trigger.attempt_number` Int64, `trigger.environment_type` LowCardinality(String), `trigger.machine_id` String, `trigger.machine_name` LowCardinality(String), `trigger.run_id` String, `trigger.task_slug` String, `trigger.worker_id` String, `trigger.worker_version` String),
    INDEX idx_run_id attributes.trigger.run_id TYPE bloom_filter(0.001) GRANULARITY 1,
    INDEX idx_task_slug attributes.trigger.task_slug TYPE bloom_filter(0.001) GRANULARITY 1
)
ENGINE = MergeTree
PARTITION BY toDate(bucket_start)
ORDER BY (organization_id, project_id, environment_id, metric_name, metric_subject, bucket_start)
TTL bucket_start + toIntervalDay(37)
SETTINGS ttl_only_drop_parts = 1, index_granularity = 8192
;

CREATE TABLE IF NOT EXISTS trigger_dev.queue_metrics_raw_v1
(
    `organization_id` LowCardinality(String),
    `project_id` LowCardinality(String),
    `environment_id` String CODEC(ZSTD(1)),
    `queue_name` String CODEC(ZSTD(1)),
    `concurrency_key` String DEFAULT '' CODEC(ZSTD(1)),
    `event_time` DateTime CODEC(Delta(4), ZSTD(1)),
    `order_key` UInt64 DEFAULT 0,
    `op` LowCardinality(String),
    `running` UInt32 DEFAULT 0,
    `queued` UInt32 DEFAULT 0,
    `queue_limit` UInt32 DEFAULT 0,
    `env_running` UInt32 DEFAULT 0,
    `env_queued` UInt32 DEFAULT 0,
    `env_limit` UInt32 DEFAULT 0,
    `throttled` UInt8 DEFAULT 0,
    `ck_backlogged` UInt32 DEFAULT 0,
    `ck_max_wait_ms` UInt32 DEFAULT 0,
    `wait_ms` UInt32 DEFAULT 0,
    `cumulative` UInt64 DEFAULT 0,
    `total_running` UInt32 DEFAULT 0,
    `total_limit` UInt32 DEFAULT 0
)
ENGINE = MergeTree
PARTITION BY toDate(event_time)
ORDER BY (organization_id, project_id, environment_id, queue_name, event_time)
TTL event_time + toIntervalHour(6)
SETTINGS non_replicated_deduplication_window = 1000, ttl_only_drop_parts = 1, index_granularity = 8192
;

CREATE TABLE IF NOT EXISTS trigger_dev.queue_metrics_v1
(
    `organization_id` LowCardinality(String),
    `project_id` LowCardinality(String),
    `environment_id` String CODEC(ZSTD(1)),
    `queue_name` String CODEC(ZSTD(1)),
    `bucket_start` DateTime CODEC(Delta(4), ZSTD(1)),
    `enqueue_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `started_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `ack_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `nack_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `dlq_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `throttled_count` SimpleAggregateFunction(sum, UInt64),
    `max_queued` SimpleAggregateFunction(max, UInt32),
    `max_running` SimpleAggregateFunction(max, UInt32),
    `max_limit` SimpleAggregateFunction(max, UInt32),
    `max_env_queued` SimpleAggregateFunction(max, UInt32),
    `max_env_running` SimpleAggregateFunction(max, UInt32),
    `max_env_limit` SimpleAggregateFunction(max, UInt32),
    `max_ck_backlogged` SimpleAggregateFunction(max, UInt32),
    `max_ck_wait_ms` SimpleAggregateFunction(max, UInt32),
    `wait_ms_sum` SimpleAggregateFunction(sum, UInt64),
    `wait_ms_count` SimpleAggregateFunction(sum, UInt64),
    `wait_quantiles` AggregateFunction(quantiles(0.5, 0.9, 0.95, 0.99), UInt32),
    `max_total_running` SimpleAggregateFunction(max, UInt32),
    `max_total_limit` SimpleAggregateFunction(max, UInt32)
)
ENGINE = AggregatingMergeTree
PARTITION BY toDate(bucket_start)
ORDER BY (organization_id, project_id, environment_id, queue_name, bucket_start)
TTL bucket_start + toIntervalDay(30)
SETTINGS ttl_only_drop_parts = 1, non_replicated_deduplication_window = 1000, index_granularity = 8192
;

CREATE MATERIALIZED VIEW IF NOT EXISTS trigger_dev.queue_metrics_mv_v1 TO trigger_dev.queue_metrics_v1
(
    `organization_id` LowCardinality(String),
    `project_id` LowCardinality(String),
    `environment_id` String,
    `queue_name` String,
    `bucket_start` DateTime,
    `enqueue_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `started_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `ack_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `nack_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `dlq_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `throttled_count` UInt64,
    `max_queued` UInt32,
    `max_running` UInt32,
    `max_limit` UInt32,
    `max_env_queued` UInt32,
    `max_env_running` UInt32,
    `max_env_limit` UInt32,
    `max_ck_backlogged` UInt32,
    `max_ck_wait_ms` UInt32,
    `max_total_running` UInt32,
    `max_total_limit` UInt32,
    `wait_ms_sum` UInt64,
    `wait_ms_count` UInt64,
    `wait_quantiles` AggregateFunction(quantiles(0.5, 0.9, 0.95, 0.99), UInt32)
)
AS SELECT
    organization_id,
    project_id,
    environment_id,
    queue_name,
    toStartOfInterval(event_time, toIntervalSecond(10)) AS bucket_start,
    deltaSumTimestampStateIf(cumulative, order_key, (op = 'enqueue') AND (concurrency_key = '')) AS enqueue_delta,
    deltaSumTimestampStateIf(cumulative, order_key, (op = 'started') AND (concurrency_key = '')) AS started_delta,
    deltaSumTimestampStateIf(cumulative, order_key, (op = 'ack') AND (concurrency_key = '')) AS ack_delta,
    deltaSumTimestampStateIf(cumulative, order_key, (op = 'nack') AND (concurrency_key = '')) AS nack_delta,
    deltaSumTimestampStateIf(cumulative, order_key, (op = 'dlq') AND (concurrency_key = '')) AS dlq_delta,
    sum(throttled) AS throttled_count,
    max(queued) AS max_queued,
    max(running) AS max_running,
    max(queue_limit) AS max_limit,
    max(env_queued) AS max_env_queued,
    max(env_running) AS max_env_running,
    max(env_limit) AS max_env_limit,
    max(ck_backlogged) AS max_ck_backlogged,
    max(ck_max_wait_ms) AS max_ck_wait_ms,
    max(total_running) AS max_total_running,
    max(total_limit) AS max_total_limit,
    sumIf(wait_ms, (op = 'started') AND (concurrency_key = '')) AS wait_ms_sum,
    countIf((op = 'started') AND (wait_ms > 0) AND (concurrency_key = '')) AS wait_ms_count,
    quantilesStateIf(0.5, 0.9, 0.95, 0.99)(wait_ms, (op = 'started') AND (wait_ms > 0) AND (concurrency_key = '')) AS wait_quantiles
FROM trigger_dev.queue_metrics_raw_v1
GROUP BY
    organization_id,
    project_id,
    environment_id,
    queue_name,
    bucket_start
;

CREATE TABLE IF NOT EXISTS trigger_dev.queue_metrics_5m_v1
(
    `organization_id` LowCardinality(String),
    `project_id` LowCardinality(String),
    `environment_id` String CODEC(ZSTD(1)),
    `queue_name` String CODEC(ZSTD(1)),
    `bucket_start` DateTime CODEC(Delta(4), ZSTD(1)),
    `enqueue_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `started_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `ack_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `nack_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `dlq_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `throttled_count` SimpleAggregateFunction(sum, UInt64),
    `max_queued` SimpleAggregateFunction(max, UInt32),
    `max_running` SimpleAggregateFunction(max, UInt32),
    `max_limit` SimpleAggregateFunction(max, UInt32),
    `max_env_queued` SimpleAggregateFunction(max, UInt32),
    `max_env_running` SimpleAggregateFunction(max, UInt32),
    `max_env_limit` SimpleAggregateFunction(max, UInt32),
    `max_ck_backlogged` SimpleAggregateFunction(max, UInt32),
    `max_ck_wait_ms` SimpleAggregateFunction(max, UInt32),
    `wait_ms_sum` SimpleAggregateFunction(sum, UInt64),
    `wait_ms_count` SimpleAggregateFunction(sum, UInt64),
    `wait_quantiles` AggregateFunction(quantiles(0.5, 0.9, 0.95, 0.99), UInt32),
    `max_total_running` SimpleAggregateFunction(max, UInt32),
    `max_total_limit` SimpleAggregateFunction(max, UInt32)
)
ENGINE = AggregatingMergeTree
PARTITION BY toDate(bucket_start)
ORDER BY (organization_id, project_id, environment_id, queue_name, bucket_start)
TTL bucket_start + toIntervalDay(30)
SETTINGS ttl_only_drop_parts = 1, non_replicated_deduplication_window = 1000, index_granularity = 8192
;

CREATE MATERIALIZED VIEW IF NOT EXISTS trigger_dev.queue_metrics_5m_mv_v1 TO trigger_dev.queue_metrics_5m_v1
(
    `organization_id` LowCardinality(String),
    `project_id` LowCardinality(String),
    `environment_id` String,
    `queue_name` String,
    `bucket_start` DateTime,
    `enqueue_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `started_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `ack_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `nack_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `dlq_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `throttled_count` UInt64,
    `max_queued` UInt32,
    `max_running` UInt32,
    `max_limit` UInt32,
    `max_env_queued` UInt32,
    `max_env_running` UInt32,
    `max_env_limit` UInt32,
    `max_ck_backlogged` UInt32,
    `max_ck_wait_ms` UInt32,
    `max_total_running` UInt32,
    `max_total_limit` UInt32,
    `wait_ms_sum` UInt64,
    `wait_ms_count` UInt64,
    `wait_quantiles` AggregateFunction(quantiles(0.5, 0.9, 0.95, 0.99), UInt32)
)
AS SELECT
    organization_id,
    project_id,
    environment_id,
    queue_name,
    toStartOfInterval(event_time, toIntervalMinute(5)) AS bucket_start,
    deltaSumTimestampStateIf(cumulative, order_key, (op = 'enqueue') AND (concurrency_key = '')) AS enqueue_delta,
    deltaSumTimestampStateIf(cumulative, order_key, (op = 'started') AND (concurrency_key = '')) AS started_delta,
    deltaSumTimestampStateIf(cumulative, order_key, (op = 'ack') AND (concurrency_key = '')) AS ack_delta,
    deltaSumTimestampStateIf(cumulative, order_key, (op = 'nack') AND (concurrency_key = '')) AS nack_delta,
    deltaSumTimestampStateIf(cumulative, order_key, (op = 'dlq') AND (concurrency_key = '')) AS dlq_delta,
    sum(throttled) AS throttled_count,
    max(queued) AS max_queued,
    max(running) AS max_running,
    max(queue_limit) AS max_limit,
    max(env_queued) AS max_env_queued,
    max(env_running) AS max_env_running,
    max(env_limit) AS max_env_limit,
    max(ck_backlogged) AS max_ck_backlogged,
    max(ck_max_wait_ms) AS max_ck_wait_ms,
    max(total_running) AS max_total_running,
    max(total_limit) AS max_total_limit,
    sumIf(wait_ms, (op = 'started') AND (concurrency_key = '')) AS wait_ms_sum,
    countIf((op = 'started') AND (wait_ms > 0) AND (concurrency_key = '')) AS wait_ms_count,
    quantilesStateIf(0.5, 0.9, 0.95, 0.99)(wait_ms, (op = 'started') AND (wait_ms > 0) AND (concurrency_key = '')) AS wait_quantiles
FROM trigger_dev.queue_metrics_raw_v1
GROUP BY
    organization_id,
    project_id,
    environment_id,
    queue_name,
    bucket_start
;

CREATE TABLE IF NOT EXISTS trigger_dev.queue_metrics_ck_v1
(
    `organization_id` LowCardinality(String),
    `project_id` LowCardinality(String),
    `environment_id` String CODEC(ZSTD(1)),
    `queue_name` String CODEC(ZSTD(1)),
    `concurrency_key` String CODEC(ZSTD(1)),
    `bucket_start` DateTime CODEC(Delta(4), ZSTD(1)),
    `enqueue_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `started_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `ack_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `max_queued` SimpleAggregateFunction(max, UInt32),
    `max_running` SimpleAggregateFunction(max, UInt32),
    `wait_ms_sum` SimpleAggregateFunction(sum, UInt64),
    `wait_ms_count` SimpleAggregateFunction(sum, UInt64),
    `max_limit` SimpleAggregateFunction(max, UInt32)
)
ENGINE = AggregatingMergeTree
PARTITION BY toDate(bucket_start)
ORDER BY (organization_id, project_id, environment_id, queue_name, concurrency_key, bucket_start)
TTL bucket_start + toIntervalDay(30)
SETTINGS ttl_only_drop_parts = 1, non_replicated_deduplication_window = 1000, index_granularity = 8192
;

CREATE MATERIALIZED VIEW IF NOT EXISTS trigger_dev.queue_metrics_ck_mv_v1 TO trigger_dev.queue_metrics_ck_v1
(
    `organization_id` LowCardinality(String),
    `project_id` LowCardinality(String),
    `environment_id` String,
    `queue_name` String,
    `concurrency_key` String,
    `bucket_start` DateTime,
    `enqueue_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `started_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `ack_delta` AggregateFunction(deltaSumTimestamp, UInt64, UInt64),
    `max_queued` UInt32,
    `max_running` UInt32,
    `max_limit` UInt32,
    `wait_ms_sum` UInt64,
    `wait_ms_count` UInt64
)
AS SELECT
    organization_id,
    project_id,
    environment_id,
    queue_name,
    concurrency_key,
    toStartOfInterval(event_time, toIntervalSecond(10)) AS bucket_start,
    deltaSumTimestampStateIf(cumulative, order_key, op = 'enqueue') AS enqueue_delta,
    deltaSumTimestampStateIf(cumulative, order_key, op = 'started') AS started_delta,
    deltaSumTimestampStateIf(cumulative, order_key, op = 'ack') AS ack_delta,
    maxIf(queued, op = 'gauge') AS max_queued,
    maxIf(running, op = 'gauge') AS max_running,
    maxIf(queue_limit, op = 'gauge') AS max_limit,
    sumIf(wait_ms, op = 'started') AS wait_ms_sum,
    countIf((op = 'started') AND (wait_ms > 0)) AS wait_ms_count
FROM trigger_dev.queue_metrics_raw_v1
WHERE concurrency_key != ''
GROUP BY
    organization_id,
    project_id,
    environment_id,
    queue_name,
    concurrency_key,
    bucket_start
;

CREATE TABLE IF NOT EXISTS trigger_dev.env_metrics_v1
(
    `organization_id` LowCardinality(String),
    `project_id` LowCardinality(String),
    `environment_id` String CODEC(ZSTD(1)),
    `bucket_start` DateTime CODEC(Delta(4), ZSTD(1)),
    `max_env_queued` SimpleAggregateFunction(max, UInt32),
    `max_env_running` SimpleAggregateFunction(max, UInt32),
    `max_env_limit` SimpleAggregateFunction(max, UInt32),
    `throttled_count` SimpleAggregateFunction(sum, UInt64),
    `wait_ms_sum` SimpleAggregateFunction(sum, UInt64),
    `wait_ms_count` SimpleAggregateFunction(sum, UInt64),
    `wait_quantiles` AggregateFunction(quantilesTDigest(0.5, 0.9, 0.95, 0.99), UInt32)
)
ENGINE = AggregatingMergeTree
PARTITION BY toDate(bucket_start)
ORDER BY (organization_id, project_id, environment_id, bucket_start)
TTL bucket_start + toIntervalDay(30)
SETTINGS ttl_only_drop_parts = 1, non_replicated_deduplication_window = 1000, index_granularity = 8192
;

CREATE MATERIALIZED VIEW IF NOT EXISTS trigger_dev.env_metrics_mv_v1 TO trigger_dev.env_metrics_v1
(
    `organization_id` LowCardinality(String),
    `project_id` LowCardinality(String),
    `environment_id` String,
    `bucket_start` DateTime,
    `max_env_queued` UInt32,
    `max_env_running` UInt32,
    `max_env_limit` UInt32,
    `throttled_count` UInt64,
    `wait_ms_sum` UInt64,
    `wait_ms_count` UInt64,
    `wait_quantiles` AggregateFunction(quantilesTDigest(0.5, 0.9, 0.95, 0.99), UInt32)
)
AS SELECT
    organization_id,
    project_id,
    environment_id,
    toStartOfInterval(event_time, toIntervalSecond(10)) AS bucket_start,
    max(env_queued) AS max_env_queued,
    max(env_running) AS max_env_running,
    max(env_limit) AS max_env_limit,
    sum(throttled) AS throttled_count,
    sumIf(wait_ms, (op = 'started') AND (concurrency_key = '')) AS wait_ms_sum,
    countIf((op = 'started') AND (wait_ms > 0) AND (concurrency_key = '')) AS wait_ms_count,
    quantilesTDigestStateIf(0.5, 0.9, 0.95, 0.99)(wait_ms, (op = 'started') AND (wait_ms > 0) AND (concurrency_key = '')) AS wait_quantiles
FROM trigger_dev.queue_metrics_raw_v1
GROUP BY
    organization_id,
    project_id,
    environment_id,
    bucket_start
;

CREATE TABLE IF NOT EXISTS trigger_dev.llm_metrics_v1
(
    `organization_id` LowCardinality(String),
    `project_id` LowCardinality(String),
    `environment_id` String CODEC(ZSTD(1)),
    `run_id` String CODEC(ZSTD(1)),
    `task_identifier` LowCardinality(String),
    `trace_id` String CODEC(ZSTD(1)),
    `span_id` String CODEC(ZSTD(1)),
    `gen_ai_system` LowCardinality(String),
    `request_model` String CODEC(ZSTD(1)),
    `response_model` String CODEC(ZSTD(1)),
    `matched_model_id` String CODEC(ZSTD(1)),
    `operation_id` LowCardinality(String),
    `finish_reason` LowCardinality(String),
    `cost_source` LowCardinality(String),
    `pricing_tier_id` String CODEC(ZSTD(1)),
    `pricing_tier_name` LowCardinality(String),
    `input_tokens` UInt64 DEFAULT 0,
    `output_tokens` UInt64 DEFAULT 0,
    `total_tokens` UInt64 DEFAULT 0,
    `usage_details` Map(LowCardinality(String), UInt64),
    `input_cost` Decimal(18, 12) DEFAULT 0,
    `output_cost` Decimal(18, 12) DEFAULT 0,
    `total_cost` Decimal(18, 12) DEFAULT 0,
    `cost_details` Map(LowCardinality(String), Decimal(18, 12)),
    `provider_cost` Decimal(18, 12) DEFAULT 0,
    `ms_to_first_chunk` Float64 DEFAULT 0,
    `tokens_per_second` Float64 DEFAULT 0,
    `metadata` Map(LowCardinality(String), String),
    `start_time` DateTime64(9) CODEC(Delta(8), ZSTD(1)),
    `duration` UInt64 DEFAULT 0 CODEC(ZSTD(1)),
    `inserted_at` DateTime64(3) DEFAULT now64(3),
    `prompt_slug` LowCardinality(String) DEFAULT '',
    `prompt_version` UInt32 DEFAULT 0,
    `base_response_model` String DEFAULT '' CODEC(ZSTD(1)),
    INDEX idx_run_id run_id TYPE bloom_filter(0.001) GRANULARITY 1,
    INDEX idx_span_id span_id TYPE bloom_filter(0.001) GRANULARITY 1,
    INDEX idx_response_model response_model TYPE bloom_filter(0.01) GRANULARITY 1,
    INDEX idx_metadata_keys mapKeys(metadata) TYPE bloom_filter(0.01) GRANULARITY 1
)
ENGINE = MergeTree
PARTITION BY toDate(inserted_at)
ORDER BY (organization_id, project_id, environment_id, toDate(inserted_at), run_id)
TTL toDateTime(inserted_at) + toIntervalDay(365)
SETTINGS ttl_only_drop_parts = 1, index_granularity = 8192
;

CREATE TABLE IF NOT EXISTS trigger_dev.llm_model_aggregates_v1
(
    `response_model` String,
    `base_response_model` String DEFAULT '',
    `gen_ai_system` LowCardinality(String),
    `minute` DateTime,
    `call_count` SimpleAggregateFunction(sum, UInt64),
    `total_input_tokens` SimpleAggregateFunction(sum, UInt64),
    `total_output_tokens` SimpleAggregateFunction(sum, UInt64),
    `total_cost` SimpleAggregateFunction(sum, Float64),
    `ttfc_quantiles` AggregateFunction(quantiles(0.5, 0.9, 0.95, 0.99), Float64),
    `tps_quantiles` AggregateFunction(quantiles(0.5, 0.9, 0.95, 0.99), Float64),
    `duration_quantiles` AggregateFunction(quantiles(0.5, 0.9, 0.95, 0.99), UInt64),
    `finish_reason_counts` SimpleAggregateFunction(sumMap, Map(String, UInt64))
)
ENGINE = AggregatingMergeTree
PARTITION BY toYYYYMM(minute)
ORDER BY (response_model, base_response_model, gen_ai_system, minute)
TTL toDate(minute) + toIntervalDay(365)
SETTINGS ttl_only_drop_parts = 1, index_granularity = 8192
;

CREATE MATERIALIZED VIEW IF NOT EXISTS trigger_dev.llm_model_aggregates_mv_v1 TO trigger_dev.llm_model_aggregates_v1
(
    `response_model` String,
    `base_response_model` String,
    `gen_ai_system` LowCardinality(String),
    `minute` DateTime,
    `call_count` UInt64,
    `total_input_tokens` UInt64,
    `total_output_tokens` UInt64,
    `total_cost` Decimal(38, 12),
    `ttfc_quantiles` AggregateFunction(quantiles(0.5, 0.9, 0.95, 0.99), Float64),
    `tps_quantiles` AggregateFunction(quantiles(0.5, 0.9, 0.95, 0.99), Float64),
    `duration_quantiles` AggregateFunction(quantiles(0.5, 0.9, 0.95, 0.99), UInt64),
    `finish_reason_counts` Map(String, UInt64)
)
AS SELECT
    response_model,
    base_response_model,
    gen_ai_system,
    toStartOfMinute(start_time) AS minute,
    count() AS call_count,
    sum(input_tokens) AS total_input_tokens,
    sum(output_tokens) AS total_output_tokens,
    sum(total_cost) AS total_cost,
    quantilesStateIf(0.5, 0.9, 0.95, 0.99)(ms_to_first_chunk, ms_to_first_chunk > 0) AS ttfc_quantiles,
    quantilesStateIf(0.5, 0.9, 0.95, 0.99)(tokens_per_second, tokens_per_second > 0) AS tps_quantiles,
    quantilesState(0.5, 0.9, 0.95, 0.99)(duration) AS duration_quantiles,
    sumMap(map(finish_reason, toUInt64(1))) AS finish_reason_counts
FROM trigger_dev.llm_metrics_v1
WHERE response_model != ''
GROUP BY
    response_model,
    base_response_model,
    gen_ai_system,
    minute
;

