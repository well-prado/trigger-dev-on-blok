-- The copy of the runs in ClickHouse, for the questions people ask in TRQL. Optional (ADR 0002): nothing is noted here
-- until a server with ANALYTICS_STORE=clickhouse has made its tables there.

CREATE TABLE analytics (
  only_one boolean PRIMARY KEY DEFAULT true CHECK (only_one),
  -- Of the tables in ClickHouse.
  version integer NOT NULL,
  -- When the copy was last kept up. Nobody notes changes for a store that has been silent for a day.
  copied_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION analytics_alive() RETURNS boolean LANGUAGE plpgsql STABLE AS $$
#variable_conflict use_column
BEGIN
  RETURN (SELECT EXISTS (SELECT FROM analytics WHERE copied_at > now() - interval '1 day'));
END
$$;

-- Runs that changed after they were copied. Only added to and taken from, so no run waits for another here.
CREATE TABLE run_changes (
  number bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id text NOT NULL,
  -- Where it was and where it went, when it moved, and how long it had waited to be taken.
  was text,
  became text,
  waited_ms integer,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE SEQUENCE run_copies;

CREATE FUNCTION note_run_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF analytics_alive() THEN
    IF TG_OP = 'INSERT' THEN
      INSERT INTO run_changes (run_id, became) VALUES (NEW.id, NEW.execution_status);
    ELSIF OLD.execution_status = NEW.execution_status THEN
      INSERT INTO run_changes (run_id) VALUES (NEW.id);
    ELSE
      INSERT INTO run_changes (run_id, was, became, waited_ms) VALUES (NEW.id, OLD.execution_status, NEW.execution_status,
        CASE WHEN OLD.execution_status = 'QUEUED' AND NEW.execution_status IN ('PENDING_EXECUTING', 'RUN_CREATED')
          THEN LEAST(2147483647, GREATEST(0, extract(epoch FROM now() - OLD.ready_at) * 1000 - CASE WHEN OLD.attempt = 0 THEN OLD.priority_ms ELSE 0 END)) END);
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER note_run_made AFTER INSERT ON runs FOR EACH ROW EXECUTE FUNCTION note_run_change();
CREATE TRIGGER note_run_changed AFTER UPDATE ON runs FOR EACH ROW
  WHEN (OLD.changed_in <> NEW.changed_in OR OLD.execution_status <> NEW.execution_status) EXECUTE FUNCTION note_run_change();

-- The tables are there: every run changed since the copy was last kept up goes to it.
CREATE FUNCTION start_analytics(made integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  since timestamptz := COALESCE((SELECT copied_at FROM analytics), '-infinity');
BEGIN
  IF NOT analytics_alive() THEN
    DELETE FROM run_changes;
    INSERT INTO run_changes (run_id) SELECT id FROM runs WHERE updated_at >= since ORDER BY created_at;
  END IF;
  INSERT INTO analytics (version) VALUES (made) ON CONFLICT (only_one) DO UPDATE SET version = made, copied_at = now();
END $$;

-- What a run gave back as JSON alone, or null when it is none: with superjson the value is under `json`.
CREATE FUNCTION plain_json(said text, type text) RETURNS json LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN said IS NULL OR NOT is_json(said) THEN NULL
    WHEN type = 'application/json' THEN CAST(said AS json)
    WHEN type = 'application/super+json' AND position('\u0000' IN said) = 0 THEN CAST(said AS json) -> 'json' END
$$;

-- A run as a line of JSON for trigger_dev.task_runs_v2, in the original's own words.
CREATE FUNCTION run_line(r runs, e environments) RETURNS text LANGUAGE plpgsql STABLE AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT translate(CAST(joined_members(json_build_object(
    'trigger_source', r.trigger_source, 'root_trigger_source', r.root_trigger_source, 'task_kind', r.task_kind,
    'buffer_item_count', COALESCE(CAST(r.buffer ->> 'itemCount' AS integer), CAST(r.task_kind = 'BUFFERED' AS integer)), 'buffer_key', COALESCE(r.buffer ->> 'bufferKey', '')), json_build_object(
    'environment_id', e.id, 'organization_id', e.organization_id, 'project_id', e.project_id, 'environment_type', e.type,
    'run_id', substr(r.id, 5), 'friendly_id', r.id, 'engine', 'V2', 'status', run_message(r) -> 'status', 'attempt', GREATEST(r.attempt, 1),
    'task_identifier', r.task, 'queue', r.queue, 'concurrency_key', r.concurrency_key, 'region', COALESCE(r.region, e.id), 'worker_queue', COALESCE(r.region, e.id),
    'schedule_id', r.schedule_id, 'batch_id', substr(r.batch_id, 7), 'root_run_id', substr(r.root_id, 5), 'parent_run_id', substr(r.parent_id, 5), 'depth', r.depth,
    'replayed_from_friendly_id', r.replayed_from, 'span_id', r.span_id, 'trace_id', r.trace_id, 'is_test', CAST(r.is_test AS integer), 'is_warm_start', CAST(r.is_warm_start AS integer),
    'idempotency_key', r.idempotency_key, 'idempotency_key_user', r.idempotency_options ->> 'key', 'idempotency_key_scope', r.idempotency_options ->> 'scope',
    'created_at', milliseconds(r.created_at), 'updated_at', milliseconds(r.updated_at), 'delay_until', milliseconds(r.delayed_until),
    'queued_at', CASE WHEN r.status NOT IN ('DELAYED', 'PENDING_VERSION') THEN milliseconds(GREATEST(r.delayed_until, r.created_at)) END,
    'started_at', milliseconds(r.started_at),
    'executed_at', (SELECT milliseconds(min(s.created_at)) FROM run_snapshots s WHERE s.run_id = r.id AND s.execution_status = 'EXECUTING'),
    'completed_at', CASE WHEN r.started_at IS NOT NULL OR r.status <> 'CANCELED' THEN milliseconds(r.finished_at) END, 'expired_at', CASE WHEN r.status = 'EXPIRED' THEN milliseconds(r.finished_at) END, 'expiration_ttl', r.ttl,
    'usage_duration_ms', r.duration_ms, 'max_duration_in_seconds', r.max_duration_seconds, 'machine_preset', r.machine, 'tags', r.tags, 'bulk_action_group_ids', ARRAY(SELECT substr(b, 6) FROM unnest(r.bulk_actions) b),
    'task_version', r.locked_version, 'sdk_version', w.sdk_version, 'cli_version', w.cli_version, 'external_deployment_id', r.external_deployment_id,
    'output', json_strip_nulls(json_build_object('data', plain_json(r.output, r.output_type))), 'error', json_strip_nulls(json_build_object('data', r.error)),
    'error_fingerprint', r.error_fingerprint, '_version', nextval('run_copies'))) AS text), E'\n', ' ')
  FROM (SELECT) one LEFT JOIN workers w ON w.id = r.worker_id
  );
END
$$;

-- Questions of a project under way. One that was never given back ends by itself.
CREATE UNLOGGED TABLE question_slots (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  until timestamptz NOT NULL
);
CREATE INDEX question_slots_project ON question_slots (project_id);
CREATE FUNCTION take_question_slot(project text, most integer) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  slot text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('question:' || project));
  DELETE FROM question_slots WHERE project_id = project AND until <= clock_timestamp();
  INSERT INTO question_slots SELECT new_id(''), project, clock_timestamp() + interval '20 seconds'
  WHERE (SELECT count(*) FROM question_slots WHERE project_id = project) < most
  RETURNING id INTO slot;
  RETURN slot;
END $$;
