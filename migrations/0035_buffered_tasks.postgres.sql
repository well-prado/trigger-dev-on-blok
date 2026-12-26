-- The items sent to a buffered task wait here, in a window for each key and region, and a window runs once with all of its
-- items: when it is full, when its time is over, or before it holds too much. Only open windows are here.
CREATE TABLE buffer_windows (
  id text PRIMARY KEY DEFAULT new_id(''),
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  task text NOT NULL,
  -- Empty when its items named none.
  buffer_key text NOT NULL,
  region text NOT NULL,
  max_items integer NOT NULL,
  items integer NOT NULL DEFAULT 0,
  bytes bigint NOT NULL DEFAULT 0,
  first_at timestamptz NOT NULL,
  due_at timestamptz NOT NULL,
  UNIQUE (environment_id, task, buffer_key, region)
);
CREATE INDEX buffer_windows_due ON buffer_windows (due_at);

CREATE TABLE buffer_items (
  window_id text NOT NULL REFERENCES buffer_windows (id) ON DELETE CASCADE,
  place integer NOT NULL,
  -- {"data", "dataType"} as the run is given it.
  packet text NOT NULL,
  tags jsonb NOT NULL,
  is_test boolean NOT NULL,
  PRIMARY KEY (window_id, place)
);

-- The keys and requests of items that came, so one sent again counts once, even after its window ran.
CREATE TABLE buffer_seen (
  mark bytea PRIMARY KEY,
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX buffer_seen_expired ON buffer_seen (expires_at);

-- Starts the run of a window its caller holds. One that cannot run becomes a failed run, which keeps its items.
CREATE FUNCTION close_window(w buffer_windows, reason text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  problem text;
  item jsonb;
BEGIN
  SELECT CASE WHEN t.task IS NULL THEN format('"%s" isn''t in its environment''s current version.', w.task) WHEN t.buffer IS NULL THEN format('"%s" isn''t a buffered task in its current version.', w.task)
    ELSE region_problem(w.environment_id, NULLIF(w.region, '')) END INTO problem
  FROM (SELECT) one LEFT JOIN worker_tasks t ON t.worker_id = worker_for(w.environment_id, NULL) AND t.task = w.task;
  SELECT jsonb_build_object('index', 0, 'id', new_id('run_'), 'task', w.task, 'payload', '{"items":[' || string_agg(i.packet, ',' ORDER BY i.place) || ']}', 'payloadType', 'application/x-trigger-buffer+json',
    'metadataType', 'application/json', 'priorityMs', 0, 'source', 'buffer', 'isTest', bool_and(i.is_test),
    'tags', (SELECT COALESCE(jsonb_agg(tag ORDER BY seen), '[]') FROM (
      SELECT tag, min(place * 100 + n) AS seen FROM buffer_items s CROSS JOIN LATERAL jsonb_array_elements_text(s.tags) WITH ORDINALITY t (tag, n) WHERE s.window_id = w.id GROUP BY tag ORDER BY seen LIMIT 10) first),
    -- Its items were accepted, so it does not expire.
    'ttl', '0') || CASE WHEN problem IS NULL THEN jsonb_build_object('region', NULLIF(w.region, ''), 'idempotencyKey', 'buffer:' || w.id, 'idempotencyExpiresAt', now() + interval '30 days',
      'buffer', jsonb_strip_nulls(jsonb_build_object('bufferKey', NULLIF(w.buffer_key, ''), 'region', NULLIF(w.region, ''), 'closeReason', reason, 'firstItemAt', milliseconds(w.first_at), 'closedAt', milliseconds(now()),
        'maxItems', w.max_items, 'maxDelayMs', milliseconds(w.due_at) - milliseconds(w.first_at))))
    ELSE jsonb_build_object('errorCode', 'UNSPECIFIED_ERROR', 'errorMessage', format('This window of %s buffered %s couldn''t run: %s Replay it once that''s fixed.', count(*), CASE count(*) WHEN 1 THEN 'item' ELSE 'items' END, problem)) END
  INTO item FROM buffer_items i WHERE i.window_id = w.id;
  PERFORM start_runs(w.environment_id, NULL, jsonb_build_array(item));
  DELETE FROM buffer_windows WHERE id = w.id;
END
$$;

-- The window an item of now goes in, held for its caller. One whose time is over runs, and another opens.
CREATE FUNCTION open_window(environment text, named text, key text, wanted_region text, most integer, delay_ms integer) RETURNS buffer_windows LANGUAGE plpgsql AS $$
DECLARE
  w buffer_windows;
BEGIN
  LOOP
    INSERT INTO buffer_windows AS o (environment_id, task, buffer_key, region, max_items, first_at, due_at)
    VALUES (environment, named, key, wanted_region, most, now(), now() + make_interval(secs => delay_ms / 1000.0))
    ON CONFLICT (environment_id, task, buffer_key, region) DO UPDATE SET max_items = o.max_items RETURNING * INTO w;
    IF w.due_at > now() THEN RETURN w; END IF;
    PERFORM close_window(w, 'time');
  END LOOP;
END
$$;

-- Adds items to the windows of a task, in their order, and starts the runs of those that are full.
CREATE FUNCTION add_to_buffer(environment text, named text, items jsonb, most integer, delay_ms integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  item record;
  w buffer_windows;
BEGIN
  FOR item IN
    WITH listed AS (
      SELECT n, l.* FROM jsonb_array_elements(items) WITH ORDINALITY AS e (i, n),
        jsonb_to_record(i) AS l (packet text, size integer, "bufferKey" text, region text, tags jsonb, "isTest" boolean, "idempotencyKey" text, "idempotencyTtlMs" integer, "requestId" text)
    ), marks AS (
      SELECT n, sha256(convert_to(CAST(json_build_array(environment, named, "bufferKey", kind, key) AS text), 'UTF8')) AS mark, ttl_ms FROM listed
      CROSS JOIN LATERAL (VALUES ('key', "idempotencyKey", "idempotencyTtlMs"), ('request', "requestId", 600000)) AS k (kind, key, ttl_ms) WHERE key IS NOT NULL
    ), firsts AS (
      SELECT DISTINCT ON (mark) mark, n, ttl_ms FROM marks ORDER BY mark, n
    ), kept AS (
      INSERT INTO buffer_seen AS s (mark, environment_id, expires_at) SELECT mark, environment, now() + make_interval(secs => ttl_ms / 1000.0) FROM firsts ORDER BY mark
      ON CONFLICT (mark) DO UPDATE SET expires_at = excluded.expires_at WHERE s.expires_at <= now() RETURNING mark
    )
    SELECT l.* FROM listed l WHERE NOT EXISTS (
      SELECT FROM marks m WHERE m.n = l.n AND NOT EXISTS (SELECT FROM firsts f JOIN kept k ON k.mark = f.mark WHERE f.mark = m.mark AND f.n = m.n))
    -- Two calls take the windows they share in one order.
    ORDER BY "bufferKey", region, n
  LOOP
    IF w.id IS NOT NULL AND (w.buffer_key, w.region) <> (item."bufferKey", item.region) THEN
      UPDATE buffer_windows o SET items = w.items, bytes = w.bytes WHERE o.id = w.id;
      w := NULL;
    END IF;
    IF w.items > 0 AND w.bytes + item.size > 3145728 THEN
      PERFORM close_window(w, 'size');
      w := NULL;
    END IF;
    IF w.id IS NULL THEN w := open_window(environment, named, item."bufferKey", item.region, most, delay_ms); END IF;
    -- One found open may have no room for this item either.
    IF w.items > 0 AND w.bytes + item.size > 3145728 THEN
      PERFORM close_window(w, 'size');
      w := open_window(environment, named, item."bufferKey", item.region, most, delay_ms);
    END IF;
    INSERT INTO buffer_items (window_id, place, packet, tags, is_test) VALUES (w.id, w.items, item.packet, item.tags, item."isTest");
    w.items := w.items + 1;
    w.bytes := w.bytes + item.size;
    IF w.items >= w.max_items THEN
      PERFORM close_window(w, 'count');
      w := NULL;
    END IF;
  END LOOP;
  UPDATE buffer_windows o SET items = w.items, bytes = w.bytes WHERE o.id = w.id;
END
$$;

-- Runs the windows whose time is over, and forgets the keys that no longer count.
CREATE FUNCTION close_due_windows(most integer) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  w buffer_windows;
  closed integer := 0;
BEGIN
  FOR w IN SELECT * FROM buffer_windows WHERE due_at <= now() ORDER BY due_at LIMIT most FOR UPDATE SKIP LOCKED LOOP
    PERFORM close_window(w, 'time');
    closed := closed + 1;
  END LOOP;
  DELETE FROM buffer_seen WHERE mark IN (SELECT mark FROM buffer_seen WHERE expires_at <= now() ORDER BY expires_at LIMIT most * 10 FOR UPDATE SKIP LOCKED);
  RETURN closed;
END
$$;
