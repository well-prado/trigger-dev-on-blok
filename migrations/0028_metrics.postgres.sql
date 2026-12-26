-- What goes to ClickHouse besides the runs: how busy each queue is, and what the runs measure of themselves.
-- The tables there and what each number means are the original's.

ALTER TABLE analytics ADD COLUMN measured_at timestamptz NOT NULL DEFAULT '-infinity';

-- What the runs measured, on its way there.
CREATE UNLOGGED TABLE run_metrics (
  number bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  line text NOT NULL
);

-- Keeps measures of runs, each a row of trigger_dev.metrics_v1 with the environment its process named. Gives how many had one here.
CREATE FUNCTION store_run_metrics(rows json) RETURNS bigint LANGUAGE sql AS $$
  WITH kept AS (
    INSERT INTO run_metrics (line)
    SELECT translate(CAST(joined_members(json_build_object('organization_id', e.organization_id, 'project_id', e.project_id), m) AS text), E'\n', ' ')
    FROM json_array_elements(rows) WITH ORDINALITY r (m, n) JOIN environments e ON e.id = m ->> 'environment_id'
    WHERE analytics_alive() ORDER BY n RETURNING 1
  )
  SELECT count(*) FROM kept
$$;

-- How many times each thing happened in a queue since `counted_from`; with a key, to the runs of that concurrency key.
CREATE TABLE queue_counters (
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  queue text NOT NULL,
  key text NOT NULL,
  op text NOT NULL,
  total bigint NOT NULL,
  counted_from timestamptz NOT NULL DEFAULT now(),
  counted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (environment_id, queue, key, op)
);

-- What a move of a run is to its queue: it came in, was taken, went back, left, or was given up with nobody starting it.
CREATE FUNCTION queue_ops(was text, became text, ending text) RETURNS text[] LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE
    WHEN became = 'QUEUED' THEN CASE WHEN was IN ('PENDING_EXECUTING', 'EXECUTING', 'EXECUTING_WITH_WAITPOINTS') THEN '{nack}' WHEN was IS DISTINCT FROM 'QUEUED' THEN '{enqueue}' ELSE '{}' END
    WHEN became = 'PENDING_EXECUTING' AND was = 'QUEUED' THEN '{started}'
    WHEN became = 'RUN_CREATED' AND was = 'QUEUED' THEN '{started,ack}'
    WHEN became = 'FINISHED' AND was = 'PENDING_EXECUTING' AND ending = 'SYSTEM_FAILURE' THEN '{dlq,ack}'
    WHEN became IN ('FINISHED', 'PENDING_CANCEL') AND was IN ('QUEUED', 'PENDING_EXECUTING', 'EXECUTING', 'EXECUTING_WITH_WAITPOINTS', 'SUSPENDED') THEN '{ack}'
    ELSE '{}' END::text[]
$$;
CREATE FUNCTION is_going(state text) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT state IN ('PENDING_EXECUTING', 'EXECUTING', 'EXECUTING_WITH_WAITPOINTS')
$$;

-- The next lines for each table of trigger_dev: the runs that changed, the longest waiting first (at most so many changes, and
-- no more once their outputs pass so many bytes), what those changes were to their queues, and as many measures.
-- Queues where nothing moved are measured every 10 seconds while runs wait or go on there.
-- Compiling it takes seconds and running it milliseconds, whatever Postgres expects.
CREATE FUNCTION take_lines(most integer, bytes bigint) RETURNS TABLE (into_table text, line text) LANGUAGE sql SET jit = off AS $$
  WITH minute AS (
    UPDATE analytics SET copied_at = now() WHERE copied_at < now() - interval '1 minute' AND analytics_alive() RETURNING 1
  ), gone AS (
    DELETE FROM queue_counters WHERE counted_at < now() - interval '1 day' AND EXISTS (SELECT FROM minute)
  ), waiting AS (
    -- Of each environment where something happened in a day, how many runs wait, next to what the runs measure.
    SELECT e.environment_id, (SELECT count(*) FROM runs WHERE environment_id = e.environment_id AND execution_status = 'QUEUED') AS n
    FROM (SELECT DISTINCT environment_id FROM queue_counters WHERE counted_at >= now() - interval '1 day' AND EXISTS (SELECT FROM minute)) e
  )
  SELECT store_run_metrics(json_agg(json_build_object('environment_id', environment_id, 'metric_name', 'queue.size.queued', 'metric_type', 'gauge', 'metric_subject', '',
    'bucket_start', CAST(floor(extract(epoch FROM now()) / 10) * 10 AS bigint), 'value', n, 'attributes', json_build_object()))) FROM waiting;

  WITH due AS (
    UPDATE analytics SET measured_at = now() WHERE measured_at <= now() - interval '9.5 seconds' AND analytics_alive() RETURNING 1
  ), waiting AS (
    SELECT c.run_id, max(c.number) AS last FROM (SELECT * FROM run_changes ORDER BY number LIMIT most) c GROUP BY c.run_id
  ), taken AS (
    SELECT * FROM (
      SELECT w.*, r, e, sum(COALESCE(octet_length(r.output), 0)) OVER (ORDER BY w.last) - COALESCE(octet_length(r.output), 0) AS before
      FROM waiting w LEFT JOIN runs r ON r.id = w.run_id LEFT JOIN environments e ON e.id = r.environment_id
    ) sized WHERE before < bytes
  ), gone AS (
    DELETE FROM run_changes c USING taken t WHERE c.run_id = t.run_id AND c.number <= t.last RETURNING c.*
  ), moves AS (
    SELECT g.*, r.environment_id, r.queue, COALESCE(r.concurrency_key, '') AS key, r.status,
      CAST(g.became = 'QUEUED' AS integer) - CAST(g.was IS NOT DISTINCT FROM 'QUEUED' AS integer) AS queued,
      CAST(is_going(g.became) AS integer) - CAST(COALESCE(is_going(g.was), false) AS integer) AS running
    FROM gone g JOIN runs r ON r.id = g.run_id WHERE g.became IS NOT NULL
  ), happened AS (
    -- Counted for the queue, and once more for the key.
    SELECT m.environment_id, m.queue, k.key, o.op, m.waited_ms, date_trunc('second', m.changed_at) AS at,
      row_number() OVER (counter ORDER BY m.number) AS nth, count(*) OVER counter AS n,
      o.op = 'started' OR lead(date_trunc('second', m.changed_at)) OVER (counter ORDER BY m.number) IS DISTINCT FROM date_trunc('second', m.changed_at) AS told
    FROM moves m CROSS JOIN unnest(queue_ops(m.was, m.became, m.status)) o (op) CROSS JOIN LATERAL (SELECT '' AS key UNION SELECT m.key) k
    WINDOW counter AS (PARTITION BY m.environment_id, m.queue, k.key, o.op)
  ), counted AS (
    INSERT INTO queue_counters AS c (environment_id, queue, key, op, total)
    SELECT environment_id, queue, key, op, count(*) FROM happened GROUP BY environment_id, queue, key, op ORDER BY environment_id, queue, key, op
    ON CONFLICT (environment_id, queue, key, op) DO UPDATE SET total = c.total + excluded.total, counted_at = now()
    RETURNING *
  ), counters AS (
    -- A counter tells what it stands at, once for a second and for each run taken. A new one first says it stood at 0.
    SELECT h.environment_id, h.queue, h.key, h.op, h.at, h.waited_ms, c.total - h.n + h.nth AS total, c.counted_from
    FROM happened h JOIN counted c USING (environment_id, queue, key, op) WHERE h.told
    UNION ALL
    SELECT h.environment_id, h.queue, h.key, h.op, h.at, NULL, 0, c.counted_from
    FROM happened h JOIN counted c USING (environment_id, queue, key, op) WHERE h.nth = 1 AND c.total = h.n
  ), busy AS (
    SELECT environment_id AS id FROM moves
    UNION SELECT id FROM environments e WHERE EXISTS (SELECT FROM due) AND (EXISTS (SELECT FROM runs r WHERE r.environment_id = e.id AND r.execution_status = 'QUEUED')
      OR EXISTS (SELECT FROM runs r WHERE r.environment_id = e.id AND r.execution_status IN ('PENDING_EXECUTING', 'EXECUTING', 'EXECUTING_WITH_WAITPOINTS')))
  ), level AS (
    SELECT b.id AS environment_id, l.* FROM busy b CROSS JOIN LATERAL (
      SELECT queue, COALESCE(concurrency_key, '') AS key, count(*) AS queued, 0 AS running, min(ready_at) AS oldest FROM runs
      WHERE environment_id = b.id AND execution_status = 'QUEUED' GROUP BY queue, COALESCE(concurrency_key, '')
      UNION ALL
      SELECT queue, COALESCE(concurrency_key, ''), 0, count(*), NULL FROM runs
      WHERE environment_id = b.id AND execution_status IN ('PENDING_EXECUTING', 'EXECUTING', 'EXECUTING_WITH_WAITPOINTS') GROUP BY queue, COALESCE(concurrency_key, '')
    ) l
  ), later AS (
    -- What came after each move, for the environment, the queue and the key: from it, the most there were at once.
    SELECT m.environment_id, s.queue, s.key, COALESCE(sum(m.queued) OVER after, 0) AS queued, COALESCE(sum(m.running) OVER after, 0) AS running
    FROM moves m CROSS JOIN LATERAL (SELECT NULL AS queue, NULL AS key UNION ALL SELECT m.queue, NULL UNION ALL SELECT m.queue, m.key WHERE m.key <> '') s
    WINDOW after AS (PARTITION BY m.environment_id, s.queue, s.key ORDER BY m.number DESC ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)
  ), above AS (
    SELECT environment_id, queue, key, -min(queued) AS queued, -min(running) AS running FROM later GROUP BY environment_id, queue, key
  ), depth AS (
    SELECT environment_id, queue, key, sum(queued) AS queued, sum(running) AS running, false AS keyed, 0 AS backlogged, NULL AS oldest FROM level GROUP BY environment_id, GROUPING SETS ((queue, key), ()) HAVING key IS DISTINCT FROM ''
    UNION ALL
    SELECT environment_id, queue, NULL, sum(queued), sum(running), bool_or(key <> ''), count(*) FILTER (WHERE key <> '' AND queued > 0), min(oldest) FILTER (WHERE key <> '') FROM level GROUP BY environment_id, queue
  ), gauge AS (
    SELECT name.environment_id, name.queue, name.key, COALESCE(d.queued, 0) + COALESCE(a.queued, 0) AS queued, COALESCE(d.running, 0) + COALESCE(a.running, 0) AS running,
      COALESCE(d.queued, 0) AS waiting, COALESCE(d.running, 0) AS going, COALESCE(d.keyed, false) AS keyed, COALESCE(d.backlogged, 0) AS backlogged, d.oldest, a.environment_id IS NOT NULL AS moved
    FROM depth d FULL JOIN above a ON (a.environment_id, COALESCE(a.queue, ''), COALESCE(a.key, '')) = (d.environment_id, COALESCE(d.queue, ''), COALESCE(d.key, ''))
      CROSS JOIN LATERAL (SELECT COALESCE(d.environment_id, a.environment_id) AS environment_id, COALESCE(d.queue, a.queue) AS queue, COALESCE(d.key, a.key) AS key) name
  )
  SELECT 'task_runs_v2', run_line(t.r, t.e) FROM taken t WHERE (t.r).id IS NOT NULL
  UNION ALL
  -- ClickHouse adds up what a counter grew by in the order of the lines, so its 0 goes before the rest.
  (SELECT 'queue_metrics_raw_v1', CAST(json_strip_nulls(json_build_object('organization_id', e.organization_id, 'project_id', e.project_id, 'environment_id', e.id, 'queue_name', c.queue, 'concurrency_key', c.key,
    'event_time', CAST(extract(epoch FROM c.at) AS bigint), 'op', c.op, 'cumulative', c.total, 'order_key', CAST(extract(epoch FROM c.counted_from) AS bigint) * 1000000000 + c.total, 'wait_ms', c.waited_ms)) AS text)
  FROM counters c JOIN environments e ON e.id = c.environment_id
  ORDER BY c.environment_id, c.queue, c.key, c.op, c.total)
  UNION ALL
  SELECT 'queue_metrics_raw_v1', CAST(json_build_object('organization_id', e.organization_id, 'project_id', e.project_id, 'environment_id', e.id, 'queue_name', g.queue, 'concurrency_key', COALESCE(g.key, ''),
    'event_time', CAST(floor(extract(epoch FROM now())) AS bigint), 'op', 'gauge', 'queued', g.queued, 'running', g.running, 'queue_limit', most.n, 'env_queued', whole.queued, 'env_running', whole.running, 'env_limit', e.max_concurrency,
    'throttled', CAST(NOT g.keyed AND g.waiting > 0 AND g.going >= most.n AS integer), 'ck_backlogged', g.backlogged, 'ck_max_wait_ms', COALESCE(GREATEST(0, floor(extract(epoch FROM now() - g.oldest) * 1000)), 0),
    'total_running', CASE WHEN total.n > 0 THEN whole_queue.running ELSE 0 END, 'total_limit', COALESCE(total.n, 0)) AS text)
  FROM gauge g JOIN environments e ON e.id = g.environment_id JOIN gauge whole ON whole.environment_id = e.id AND whole.queue IS NULL
    JOIN gauge whole_queue ON whole_queue.environment_id = e.id AND whole_queue.queue = g.queue AND whole_queue.key IS NULL
    LEFT JOIN queues q ON q.environment_id = e.id AND q.name = g.queue LEFT JOIN queue_key_limits k ON k.queue_id = q.id AND k.key = g.key AND k.expires_at > now()
    CROSS JOIN LATERAL (SELECT LEAST(COALESCE(key_limit(q, k.concurrency_limit), e.max_concurrency), e.max_concurrency) AS n) most CROSS JOIN LATERAL (SELECT COALESCE(q.total_override, q.total_limit) AS n) total
  WHERE g.queue IS NOT NULL AND (g.key IS NULL OR g.moved)
$$;

CREATE FUNCTION take_run_metrics(most integer) RETURNS TABLE (into_table text, line text) LANGUAGE sql AS $$
  WITH gone AS (DELETE FROM run_metrics WHERE number IN (SELECT number FROM run_metrics ORDER BY number LIMIT most) RETURNING number, line)
  SELECT 'metrics_v1', line FROM gone ORDER BY number
$$;
