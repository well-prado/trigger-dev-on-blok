-- A run whose payload is a file, replayed into another environment: the file is copied to where that one may read it, as
-- copyPacketToEnvironment of Trigger.dev 4.9.10 does.

-- Where the copy goes. `folder` keeps the copies of two replays apart.
CREATE FUNCTION copied_payload(pointer text, into_environment text, folder text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT 'env/' || into_environment || '/replays/' || folder || '/' || regexp_replace(pointer, '^.*/', '')
$$;

-- The runs an action does something with next, newest first.
CREATE FUNCTION bulk_action_next(b bulk_actions, most integer) RETURNS SETOF runs LANGUAGE sql STABLE AS $$
  SELECT r.* FROM runs_of(b.environment_id, b.filter) r WHERE b.seen_id IS NULL OR (r.created_at, r.id) < (b.seen_at, b.seen_id) ORDER BY r.created_at DESC, r.id DESC LIMIT most
$$;

-- The files to copy before its next step, by the keys of the store.
CREATE FUNCTION bulk_action_files(moving text, most integer) RETURNS TABLE (id text, "from" text, "to" text) LANGUAGE sql STABLE AS $$
  SELECT r.id, p.key, 'packets/' || copied_payload(r.payload, b.into_environment, b.id || '/' || r.id)
  FROM bulk_actions b CROSS JOIN LATERAL bulk_action_next(b, most) r CROSS JOIN LATERAL find_packet(r.environment_id, r.payload) p
  WHERE b.id = moving AND b.status = 'PENDING' AND b.type = 'REPLAY' AND b.into_environment <> b.environment_id AND r.payload_type = 'application/store' AND p.key IS NOT NULL
$$;

DROP FUNCTION replay_runs(text, text[], text, text, text, text);
-- New runs with the task, payload, tags and settings of old ones, for an action over many, as in 0030. They go to `into`
-- when it is said, but for those whose payload is a file that is not among the `copied`; and to `wanted_version`.
CREATE FUNCTION replay_runs(environment text, ids text[], wanted_region text, bulk text, into_environment text DEFAULT NULL, wanted_version text DEFAULT NULL, copied text[] DEFAULT '{}') RETURNS SETOF text LANGUAGE sql AS $$
  SELECT made.id FROM (
    SELECT environment_id, jsonb_agg(item) AS items FROM (
      SELECT e.id AS environment_id, handed.on_to || jsonb_build_object('index', row_number() OVER (), 'id', new_id('run_'), 'priorityMs', 0, 'source', 'dashboard', 'bulkAction', bulk,
        'ttl', CASE WHEN r.payload_type = 'application/x-trigger-buffer+json' THEN '0' END,
        'lockedVersion', CASE wanted_version WHEN 'original' THEN r.locked_version ELSE wanted_version END,
        'region', CASE WHEN wanted_region <> '' AND region_problem(e.id, wanted_region) IS NULL THEN wanted_region ELSE handed.on_to ->> 'region' END)
        || CASE WHEN r.environment_id <> e.id AND r.payload_type = 'application/store' THEN jsonb_build_object('payload', copied_payload(r.payload, e.id, bulk || '/' || r.id)) ELSE '{}' END AS item
      FROM runs r JOIN environments e ON e.id = COALESCE(into_environment, r.environment_id) AND (into_environment IS NULL OR e.archived_at IS NULL)
      CROSS JOIN LATERAL (SELECT replay_of(r, e.id) AS on_to) handed
      WHERE r.id = ANY (ids) AND r.environment_id = environment AND (e.id = r.environment_id OR r.payload_type IS DISTINCT FROM 'application/store' OR r.id = ANY (copied))
    ) listed GROUP BY environment_id
  ) l CROSS JOIN LATERAL start_runs(l.environment_id, NULL, l.items) made
$$;

DROP FUNCTION move_bulk_action(text, integer);
-- Does one step, and says if there is another. `copied` are the runs whose file is in the other environment by now.
CREATE FUNCTION move_bulk_action(moving text, most integer, copied text[] DEFAULT '{}') RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
  b bulk_actions;
  found runs[];
  ids text[];
  over text[];
  done integer;
  started text[];
  refused text;
  more boolean;
BEGIN
  SELECT * INTO b FROM bulk_actions WHERE id = moving FOR UPDATE;
  IF b.status IS DISTINCT FROM 'PENDING' THEN RETURN false; END IF;
  found := ARRAY(SELECT r FROM bulk_action_next(b, most + 1) r);
  more := cardinality(found) > most;
  found := found[1:most];
  ids := ARRAY(SELECT r.id FROM unnest(found) r);
  IF b.type = 'CANCEL' THEN
    over := ARRAY(SELECT r.id FROM runs r WHERE r.id = ANY (ids) AND r.execution_status IN ('FINISHED', 'PENDING_CANCEL') ORDER BY r.id FOR NO KEY UPDATE);
    done := cancel_runs(ids, 'Bulk action ' || b.id || ' cancelled run', false);
    UPDATE runs SET bulk_actions = bulk_actions || b.id WHERE id = ANY (ids);
    refused := 'Already finished';
  ELSE
    started := ARRAY(SELECT replay_runs(b.environment_id, ids, b.region, b.id, b.into_environment, b.version, copied));
    done := cardinality(started);
    over := ARRAY(SELECT unnest(ids) EXCEPT SELECT replayed_from FROM runs WHERE id = ANY (started));
    refused := CASE WHEN EXISTS (SELECT 1 FROM environments e WHERE e.id = COALESCE(b.into_environment, b.environment_id) AND e.archived_at IS NULL)
      THEN 'The run''s payload couldn''t be copied to that environment' ELSE 'Can''t replay a run on an archived environment' END;
  END IF;
  INSERT INTO bulk_action_failures (bulk_action_id, run_id, reason) SELECT b.id, id, refused FROM unnest(over) id LIMIT GREATEST(0, 1000 - b.failed);
  UPDATE bulk_actions SET succeeded = succeeded + done, failed = failed + cardinality(ids) - done, moved_at = now(),
    seen_at = COALESCE((found[cardinality(found)]).created_at, seen_at), seen_id = COALESCE((found[cardinality(found)]).id, seen_id),
    status = CASE WHEN more THEN 'PENDING' ELSE 'COMPLETED' END, completed_at = CASE WHEN NOT more THEN now() END
  WHERE id = b.id;
  RETURN more;
END
$$;
