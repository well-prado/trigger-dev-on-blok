-- Following runs live, in the protocol of Electric's shapes: https://electric-sql.com/docs/api/http. A client asks for the
-- rows as they are, then again and again for what changed since the answer before. That moment is a Postgres snapshot,
-- which the client keeps as its cursor, so no server remembers who follows what, and a change is never missed or told twice
-- however transactions overlap.
ALTER TABLE runs ADD COLUMN changed_in xid8 NOT NULL DEFAULT pg_current_xact_id();
CREATE INDEX runs_tags ON runs USING gin (tags) WHERE tags <> '{}';

-- Which channels somebody follows. A notice makes every commit wait for the others, which halves the moves per second, so
-- a change is told only where it is heard. Lost in a crash of the database: the next request of each follower is back in it.
CREATE UNLOGGED TABLE followers (
  channel text PRIMARY KEY,
  until timestamptz NOT NULL
);

-- Whoever follows says so with each request. Written once every few minutes at most, and removed by the engine's clock.
CREATE FUNCTION follow(followed text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO followers AS f (channel, until) VALUES (followed, now() + interval '5 minutes')
  ON CONFLICT (channel) DO UPDATE SET until = excluded.until WHERE f.until < now() + interval '3 minutes'
$$;

-- Tells whoever follows the run, its batch or its environment to look again, once the change is committed.
CREATE FUNCTION tell_run_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('blok_kv', 'p * ' || json_build_object('c', channel, 'm', NULL))
  FROM followers WHERE channel IN ('run:' || NEW.id, 'runs:' || NEW.environment_id, 'batch:' || NEW.batch_id) AND until > now();
  RETURN NULL;
END
$$;
CREATE FUNCTION mark_run_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.changed_in := pg_current_xact_id();
  RETURN NEW;
END
$$;
-- A heartbeat is not a change.
CREATE TRIGGER mark_run_change BEFORE UPDATE ON runs FOR EACH ROW
  WHEN (OLD.snapshot_id <> NEW.snapshot_id OR OLD.metadata IS DISTINCT FROM NEW.metadata OR OLD.tags <> NEW.tags OR OLD.bulk_actions <> NEW.bulk_actions OR OLD.streams <> NEW.streams OR OLD.delayed_until IS DISTINCT FROM NEW.delayed_until)
  EXECUTE FUNCTION mark_run_change();
CREATE TRIGGER tell_run_made AFTER INSERT ON runs FOR EACH ROW EXECUTE FUNCTION tell_run_change();
CREATE TRIGGER tell_run_changed AFTER UPDATE ON runs FOR EACH ROW WHEN (OLD.changed_in <> NEW.changed_in) EXECUTE FUNCTION tell_run_change();

-- Whether a change came after the moment a cursor names; anything did when there is none.
CREATE FUNCTION changed_since(changed xid8, seen text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT seen IS NULL OR NOT pg_visible_in_snapshot(changed, CAST(seen AS pg_snapshot)) AND pg_visible_in_snapshot(changed, pg_current_snapshot())
$$;

-- The columns of a run, and the types a client reads their text with. A client may leave out all but those that name the run.
CREATE FUNCTION shape_columns(skipped text) RETURNS jsonb LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT jsonb_object_agg(name, CASE WHEN type = 'text[]' THEN '{"type": "text", "dims": 1}' ELSE jsonb_build_object('type', type) END)
  FROM (VALUES ('id', 'text'), ('taskIdentifier', 'text'), ('createdAt', 'timestamp'), ('updatedAt', 'timestamp'), ('startedAt', 'timestamp'),
    ('delayUntil', 'timestamp'), ('queuedAt', 'timestamp'), ('expiredAt', 'timestamp'), ('completedAt', 'timestamp'), ('friendlyId', 'text'),
    ('number', 'int4'), ('isTest', 'bool'), ('status', 'text'), ('usageDurationMs', 'int4'), ('costInCents', 'float8'), ('baseCostInCents', 'float8'),
    ('ttl', 'text'), ('payload', 'text'), ('payloadType', 'text'), ('metadata', 'text'), ('metadataType', 'text'), ('output', 'text'),
    ('outputType', 'text'), ('runTags', 'text[]'), ('error', 'jsonb'), ('realtimeStreams', 'text[]')) c (name, type)
  WHERE name IN ('id', 'taskIdentifier', 'friendlyId', 'status', 'createdAt') OR name <> ALL (string_to_array(replace(COALESCE(skipped, ''), ' ', ''), ','))
$$;

-- A list as text, each member in quotes; null when it is empty.
CREATE FUNCTION shape_list(members text[]) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT '{' || string_agg('"' || replace(replace(m, '\', '\\'), '"', '\"') || '"', ',') || '}' FROM unnest(members) m
$$;

-- A run as text in columns, with the names and states of the original's own table.
CREATE FUNCTION shape_row(r runs, version text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('id', substr(r.id, 5), 'friendlyId', r.id, 'taskIdentifier', r.task, 'number', '0', 'isTest', left(CAST(r.is_test AS text), 1),
    'status', CASE WHEN r.status = 'DEQUEUED' THEN status_named(r.status, version) ELSE CASE r.status WHEN 'QUEUED' THEN 'PENDING' WHEN 'WAITING' THEN 'WAITING_TO_RESUME' WHEN 'COMPLETED' THEN 'COMPLETED_SUCCESSFULLY' WHEN 'FAILED' THEN 'COMPLETED_WITH_ERRORS' ELSE r.status END END,
    'createdAt', left(iso(r.created_at), -1), 'updatedAt', left(iso(r.updated_at), -1), 'startedAt', left(iso(r.started_at), -1), 'delayUntil', left(iso(r.delayed_until), -1),
    'queuedAt', CASE WHEN r.status <> 'DELAYED' THEN left(iso(COALESCE(r.delayed_until, r.created_at)), -1) END,
    'expiredAt', CASE WHEN r.status = 'EXPIRED' THEN left(iso(r.finished_at), -1) END, 'completedAt', left(iso(r.finished_at), -1),
    'usageDurationMs', CAST(r.duration_ms AS text), 'costInCents', '0', 'baseCostInCents', '0', 'ttl', r.ttl,
    'payload', COALESCE(r.payload, ''), 'payloadType', r.payload_type, 'metadata', r.metadata, 'metadataType', r.metadata_type,
    'output', r.output, 'outputType', COALESCE(r.output_type, 'application/json'),
    'runTags', shape_list(r.tags), 'error', CAST(r.error AS text), 'realtimeStreams', COALESCE(shape_list(r.streams), '{}'))
$$;

-- The answer to a client: the rows it does not have yet, and what it must send back to go on from here.
CREATE FUNCTION shape_answer(rows runs[], seen text, given_offset text, handle text, skipped text, version text) RETURNS TABLE (
  body text, "offset" text, "handle" text, cursor text, "schema" text, changes integer
) LANGUAGE sql STABLE AS $$
  SELECT CAST(COALESCE((
      SELECT jsonb_agg(jsonb_build_object('key', '"public"."TaskRun"/"' || substr(r.id, 5) || '"', 'headers', jsonb_build_object('operation', CASE WHEN seen IS NULL THEN 'insert' ELSE 'update' END),
        'value', (SELECT jsonb_object_agg(key, value) FROM jsonb_each(shape_row(r, version)) WHERE shape_columns(skipped) ? key)) ORDER BY r.created_at, r.id)
      FROM unnest(rows) r
    ), '[]') || '[{"headers": {"control": "up-to-date"}}]' AS text),
    CASE WHEN seen IS NULL OR cardinality(rows) > 0 THEN CAST(CAST(extract(epoch FROM clock_timestamp()) * 1000000 AS bigint) AS text) || '_0' ELSE given_offset END,
    handle, CAST(pg_current_snapshot() AS text), CAST(shape_columns(skipped) AS text), cardinality(rows)
$$;

-- The moment a client saw last, from what it sent; null when it starts, or starts over.
CREATE FUNCTION shape_seen(live text, handle text, cursor text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN live = 'true' AND handle IS NOT NULL AND cursor ~ '^\d{1,18}:\d{1,18}:(\d{1,18}(,\d{1,18})*)?$' THEN cursor END
$$;

-- From when on a feed of many runs looks: as long ago as the client says, and a day at most. The handle keeps it, so it stays.
CREATE FUNCTION shape_floor(handle text, ago text) RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT GREATEST(now() - interval '24 hours', CASE WHEN handle ~ '^runs_\d{1,14}_' THEN to_timestamp(CAST(split_part(handle, '_', 2) AS bigint) / 1000.0)
    ELSE now() - read_period(ago) END)
$$;
