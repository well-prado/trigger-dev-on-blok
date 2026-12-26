-- Webhooks that come in: the addresses a project's code declares for providers to call, what came to each, and who got it.
-- An event is taken in one transaction: its runs, sessions and waiters have it, or the provider is told to send it again.
-- What the code of a version declares, as workers/read-manifest@1 read it; null when its CLI knew no webhooks.
ALTER TABLE workers ADD COLUMN webhooks json;

CREATE TABLE webhook_endpoints (
  id text PRIMARY KEY DEFAULT new_id('wh_'),
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  -- The secret part of its address.
  opaque_id text NOT NULL UNIQUE DEFAULT rtrim(translate(encode(uuid_send(gen_random_uuid()), 'base64'), '+/', '-_'), '='),
  declared_id text NOT NULL,
  source text NOT NULL,
  -- Who listens, how a request is checked and what each run is told, as the code says it.
  targets json NOT NULL,
  verifier json NOT NULL,
  metadata json NOT NULL,
  secret_provisioning text NOT NULL,
  setup_prompt text,
  is_declared boolean NOT NULL DEFAULT true,
  turned_off_at timestamptz,
  -- What the provider signs with, the one before it while that is still good, and a mark that tells the same one again.
  secret_sealed text,
  secret_mark text,
  previous_sealed text,
  previous_until timestamptz,
  -- When the provider itself sent the secret.
  captured_at timestamptz,
  -- What a provider says to have an address proven with GET.
  verify_token_sealed text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (environment_id, declared_id)
);

CREATE TABLE webhook_deliveries (
  -- They sort by the time they came.
  id text PRIMARY KEY CHECK (starts_with(id, 'whd_')),
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  endpoint_id text NOT NULL REFERENCES webhook_endpoints (id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('succeeded', 'failed', 'filtered', 'unmatched')),
  external_id text NOT NULL,
  key text NOT NULL,
  is_test boolean NOT NULL,
  event json,
  headers json NOT NULL,
  body_hash text NOT NULL,
  error text,
  filter_reason text,
  targets json NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX webhook_deliveries_page ON webhook_deliveries (environment_id, id DESC);
CREATE INDEX webhook_deliveries_endpoint ON webhook_deliveries (endpoint_id, id DESC);
CREATE INDEX webhook_deliveries_old ON webhook_deliveries (created_at);

-- The events of the last hours, so one sent again is not taken twice.
CREATE TABLE webhook_seen (
  endpoint_id text NOT NULL REFERENCES webhook_endpoints (id) ON DELETE CASCADE,
  key text NOT NULL,
  delivery_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (endpoint_id, key)
);
CREATE INDEX webhook_seen_old ON webhook_seen (expires_at);

-- A token that the first event with these values completes. `shape` names the paths it looks at, and is `url` for one with
-- an address of its own.
CREATE TABLE webhook_waiters (
  id text PRIMARY KEY REFERENCES waitpoints (id) ON DELETE CASCADE,
  environment_id text NOT NULL,
  endpoint_id text NOT NULL REFERENCES webhook_endpoints (id) ON DELETE CASCADE,
  shape text NOT NULL,
  paths text[] NOT NULL,
  wanted text NOT NULL,
  filter text,
  expires_at timestamptz NOT NULL,
  delivery_id text,
  ended_at timestamptz
);
CREATE INDEX webhook_waiters_live ON webhook_waiters (endpoint_id, shape, wanted) WHERE ended_at IS NULL;
CREATE INDEX webhook_waiters_environment ON webhook_waiters (environment_id, expires_at) WHERE ended_at IS NULL;

CREATE FUNCTION forget_old_webhooks(most integer) RETURNS void LANGUAGE sql AS $$
  DELETE FROM webhook_deliveries WHERE id IN (SELECT id FROM webhook_deliveries WHERE created_at < now() - interval '30 days' ORDER BY created_at LIMIT most);
  DELETE FROM webhook_seen WHERE (endpoint_id, key) IN (SELECT endpoint_id, key FROM webhook_seen WHERE expires_at < now() ORDER BY expires_at LIMIT most)
$$;

-- Makes the addresses of an environment those that a version of its code declares. One that is gone from the code takes nothing
-- more, and one a person turned off stays off. A version whose CLI knew no webhooks changes nothing.
CREATE FUNCTION sync_webhooks(environment text, worker text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  declared json := (SELECT webhooks FROM workers WHERE id = worker);
BEGIN
  IF declared IS NULL THEN RETURN; END IF;
  INSERT INTO webhook_endpoints AS e (environment_id, declared_id, source, targets, verifier, metadata, secret_provisioning, setup_prompt)
  SELECT environment, d.id, d.source, d.targets, d.verifier, d.metadata, d."secretProvisioning", d."setupPrompt"
  FROM json_to_recordset(declared) AS d (id text, source text, targets json, verifier json, metadata json, "secretProvisioning" text, "setupPrompt" text) ORDER BY d.id
  ON CONFLICT (environment_id, declared_id) DO UPDATE SET source = excluded.source, targets = excluded.targets, verifier = excluded.verifier, metadata = excluded.metadata,
    secret_provisioning = excluded.secret_provisioning, setup_prompt = excluded.setup_prompt, is_declared = true, updated_at = now();
  UPDATE webhook_endpoints SET is_declared = false, updated_at = now()
  WHERE environment_id = environment AND is_declared AND declared_id NOT IN (SELECT d ->> 'id' FROM json_array_elements(declared) d);
END
$$;

CREATE FUNCTION is_active(e webhook_endpoints) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT e.is_declared AND e.turned_off_at IS NULL $$;

-- An address by its id or by the name the code gives it, which never starts like an id.
CREATE FUNCTION find_webhook(environment text, named text) RETURNS webhook_endpoints LANGUAGE sql STABLE AS $$
  SELECT e FROM webhook_endpoints e WHERE e.environment_id = environment AND CASE WHEN starts_with(named, 'wh_') THEN e.id = named ELSE e.declared_id = named END
$$;

CREATE FUNCTION webhook_url(e webhook_endpoints, origin text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT origin || '/webhooks/v1/ingest/' || e.opaque_id $$;

CREATE FUNCTION webhook_shown(e webhook_endpoints, origin text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', e.id, 'declaredId', e.declared_id, 'source', e.source, 'status', CASE WHEN is_active(e) THEN 'active' ELSE 'inactive' END,
    'secretProvisioning', e.secret_provisioning, 'secretSet', e.secret_sealed IS NOT NULL, 'tenantId', NULL, 'externalRef', NULL, 'url', webhook_url(e, origin),
    'createdAt', iso(e.created_at), 'updatedAt', iso(e.updated_at))
$$;

-- What webhooks/describe@1 needs to say how an address is set up at its provider.
CREATE FUNCTION webhook_described(e webhook_endpoints, origin text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('shown', webhook_shown(e, origin), 'targets', e.targets, 'verifier', e.verifier, 'setupPrompt', e.setup_prompt, 'projectRef', p.external_ref,
    'environmentType', n.type, 'branch', n.branch_name, 'page', format('%s/orgs/%s/projects/%s/env/%s/webhooks/endpoints/%s', origin, o.slug, p.slug, n.slug, e.id))
  FROM environments n JOIN projects p ON p.id = n.project_id JOIN organizations o ON o.id = p.organization_id WHERE n.id = e.environment_id
$$;

CREATE FUNCTION delivery_shown(d webhook_deliveries, listed boolean) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN listed THEN brief ELSE joined_members(brief, json_build_object('idempotencyKey', d.key, 'event', d.event, 'headers', d.headers, 'rawBodyHash', d.body_hash,
    'error', d.error, 'filterReason', d.filter_reason, 'targets', d.targets, 'updatedAt', iso(d.created_at))) END
  FROM webhook_endpoints e CROSS JOIN LATERAL (SELECT json_build_object('id', d.id, 'endpoint', json_build_object('id', e.id, 'declaredId', e.declared_id), 'status', d.status,
    'externalDeliveryId', d.external_id, 'isTest', d.is_test, 'createdAt', iso(d.created_at), 'processedAt', iso(d.created_at)) AS brief) b
  WHERE e.id = d.endpoint_id
$$;

-- What webhooks/receive@1 needs of an address to read what came there. `sealed` holds the secrets it may be signed with, the
-- newest first; `waiter`, the one whose own address was called.
CREATE FUNCTION webhook_to_receive(opaque text, waiter text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', e.id, 'declaredId', e.declared_id, 'source', e.source, 'isActive', is_active(e), 'metadata', e.metadata, 'targets', e.targets, 'verifier', e.verifier,
    'sealed', array_remove(ARRAY[e.secret_sealed, CASE WHEN e.previous_until > now() THEN e.previous_sealed END], NULL),
    'shapes', (SELECT COALESCE(json_agg(json_build_object('shape', shape, 'paths', paths)), '[]') FROM (
      SELECT DISTINCT shape, paths FROM webhook_waiters w WHERE w.endpoint_id = e.id AND w.ended_at IS NULL AND w.expires_at > now() AND w.shape <> 'url') s),
    'waiter', (SELECT json_build_object('id', w.id, 'signature', left(p.callback_key, 24)) FROM webhook_waiters w JOIN waitpoints p ON p.id = w.id WHERE w.id = waiter AND w.endpoint_id = e.id))
  FROM webhook_endpoints e WHERE e.opaque_id = opaque
$$;

-- Gives a target of a delivery its end: the event goes to a conversation, which it may start.
CREATE FUNCTION send_to_session(environment text, delivery text, target json) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  wanted json := target -> 'session';
  key text := wanted ->> 'key';
  s sessions := hold_session(environment, key);
  is_new boolean := false;
BEGIN
  IF s.id IS NULL AND wanted -> 'config' IS NULL THEN
    RETURN json_build_object('status', 'filtered', 'reason', 'startOn: not a session-start event');
  ELSIF s.id IS NULL THEN
    INSERT INTO sessions (id, environment_id, external_id, type, task, trigger_config, run_options)
    VALUES (wanted ->> 'id', environment, key, 'chat.agent', wanted ->> 'task', wanted -> 'config', CAST(wanted -> 'options' AS jsonb)) ON CONFLICT (environment_id, external_id) DO NOTHING;
    is_new := FOUND;
    s := hold_session(environment, key);
  END IF;
  IF s.task <> wanted ->> 'task' THEN
    RETURN json_build_object('status', 'failed', 'error', format('Session "%s" belongs to agent "%s", not "%s"', key, s.task, wanted ->> 'task'));
  ELSIF session_ended(s) IS NOT NULL THEN
    RETURN json_build_object('status', 'failed', 'error', 'Session is closed or expired');
  END IF;
  SELECT (e.s).* INTO s FROM ensure_session_run(s, CASE WHEN is_new THEN 'initial' ELSE 'continuation' END) e;
  PERFORM write_session(s, 'in', '', CAST(wanted -> 'message' AS text), delivery || ':' || (target ->> 'id'));
  RETURN json_build_object('status', 'succeeded', 'runId', s.current_run_id, 'sessionId', s.id);
END
$$;

-- Lets go the runs that wait for this event at this address, and says how many. The token is locked first, as in a cancel.
CREATE FUNCTION wake_webhook_waiters(e webhook_endpoints, came json) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  claimed text[];
BEGIN
  SELECT array_agg(id) INTO claimed FROM (
    SELECT p.id FROM webhook_waiters w JOIN waitpoints p ON p.id = w.id
    WHERE w.endpoint_id = e.id AND w.ended_at IS NULL AND w.expires_at > now() AND p.completed_at IS NULL
      AND CASE WHEN came ->> 'waiter' IS NOT NULL THEN w.id = came ->> 'waiter' ELSE EXISTS (
        SELECT FROM json_to_recordset(came -> 'wanted') AS k (shape text, wanted text) WHERE k.shape = w.shape AND k.wanted = w.wanted) END
      AND (w.filter IS NULL OR w.filter IN (SELECT json_array_elements_text(came -> 'passing')))
    ORDER BY p.id FOR NO KEY UPDATE OF p) w;
  UPDATE webhook_waiters SET ended_at = now(), delivery_id = came ->> 'id' WHERE id = ANY (claimed);
  UPDATE waitpoints SET completed_at = now(), output_type = 'application/json',
    output = format('{"event":%s,"headers":%s,"deliveryId":%s,"endpoint":%s}', came -> 'event', came -> 'headers', came -> 'id', came -> 'endpoint')
  WHERE id = ANY (claimed);
  RETURN COALESCE(cardinality(claimed), 0);
END
$$;

-- Takes what webhooks/receive@1 read at an address and gives what the provider is told. An event that came before gets the
-- answer of the first time. `sealed` is the secret the provider sent of itself, for an address with none.
CREATE FUNCTION take_webhook(endpoint text, came json, sealed text) RETURNS answer LANGUAGE plpgsql AS $$
DECLARE
  e webhook_endpoints;
  delivery text := came ->> 'id';
  first text;
  had_waiters boolean;
  woken integer;
  results json[];
  outcome text;
  problem text;
BEGIN
  IF sealed <> '' THEN
    UPDATE webhook_endpoints SET secret_sealed = sealed, captured_at = now(), updated_at = now() WHERE id = endpoint AND secret_sealed IS NULL;
    IF FOUND THEN RETURN CAST(ROW(200, 'text/plain', '') AS answer); END IF;
  END IF;
  IF delivery IS NULL THEN RETURN json_populate_record(CAST(NULL AS answer), came -> 'answer'); END IF;
  SELECT * INTO e FROM webhook_endpoints WHERE id = endpoint FOR KEY SHARE;
  IF e.id IS NULL THEN RETURN as_json(404, '{"error":"Not found"}'); END IF;

  IF came ->> 'gate' IS NOT NULL THEN
    INSERT INTO webhook_seen AS s (endpoint_id, key, delivery_id, expires_at) VALUES (e.id, came ->> 'gate', delivery, now() + interval '6 hours')
    ON CONFLICT (endpoint_id, key) DO UPDATE SET delivery_id = CASE WHEN s.expires_at <= now() THEN excluded.delivery_id ELSE s.delivery_id END,
      expires_at = CASE WHEN s.expires_at <= now() THEN excluded.expires_at ELSE s.expires_at END
    RETURNING s.delivery_id INTO first;
  END IF;

  IF first IS NULL OR first = delivery THEN
    had_waiters := came ->> 'waiter' IS NOT NULL OR json_array_length(came -> 'wanted') > 0 OR CAST(came ->> 'hadWaiters' AS boolean);
    woken := CASE WHEN had_waiters THEN wake_webhook_waiters(e, came) ELSE 0 END;
    WITH targets AS (
      SELECT t, place FROM json_array_elements(came -> 'targets') WITH ORDINALITY AS l (t, place)
    ), runs AS (
      SELECT r.id, r.place FROM (SELECT jsonb_agg(jsonb_build_object('index', place, 'source', 'webhook', 'id', new_id('run_'), 'task', t ->> 'task', 'payloadType', 'application/json', 'metadataType', 'application/json',
          'payload', format('{"event":%s,"headers":%s,"endpoint":%s}', came -> 'event', came -> 'headers', came -> 'endpoint'), 'metadata', CAST(e.metadata AS text),
          'tags', json_build_array('webhook:endpoint:' || e.id, 'webhook:source:' || e.source), 'priorityMs', 0, 'isTest', false,
          'idempotencyKey', e.id || ':' || (came ->> 'key'), 'idempotencyExpiresAt', now() + CASE e.source WHEN 'stripe' THEN interval '3 days' ELSE interval '1 day' END)) AS items,
          array_agg(place ORDER BY place) AS places FROM targets WHERE t ->> 'task' IS NOT NULL) i
      CROSS JOIN LATERAL (SELECT s.id, i.places[s.n] AS place FROM start_runs(e.environment_id, NULL, i.items) WITH ORDINALITY AS s (id, "isCached", claims, n)) r
      WHERE i.items IS NOT NULL
    ), ended AS (
      SELECT place, t ->> 'id' AS id, t ->> 'type' AS type, CASE WHEN t ->> 'task' IS NOT NULL THEN json_build_object('status', 'succeeded', 'runId', (SELECT r.id FROM runs r WHERE r.place = targets.place))
        WHEN t -> 'session' IS NOT NULL THEN send_to_session(e.environment_id, delivery, t) ELSE t END AS end
      FROM targets ORDER BY place
    )
    SELECT COALESCE(array_agg(json_build_object('id', id, 'type', type, 'status', "end" ->> 'status', 'reason', "end" ->> 'reason', 'error', "end" ->> 'error',
      'runId', "end" ->> 'runId', 'sessionId', "end" ->> 'sessionId', 'waiters', NULL) ORDER BY place), '{}') INTO results FROM ended;
    IF woken > 0 THEN
      results := results || json_build_object('id', 'waiters', 'type', 'waiter', 'status', 'succeeded', 'reason', NULL, 'error', NULL, 'runId', NULL, 'sessionId', NULL,
        'waiters', json_build_object('matched', woken, 'resumed', woken, 'failed', 0));
    END IF;

    SELECT string_agg((r ->> 'id') || ': ' || (r ->> 'error'), '; ' ORDER BY n) INTO problem FROM unnest(results) WITH ORDINALITY AS l (r, n) WHERE r ->> 'status' = 'failed';
    outcome := CASE WHEN problem IS NOT NULL THEN 'failed' WHEN EXISTS (SELECT FROM unnest(results) r WHERE r ->> 'status' = 'succeeded') THEN 'succeeded'
      WHEN had_waiters THEN 'unmatched' ELSE 'filtered' END;
    INSERT INTO webhook_deliveries (id, environment_id, endpoint_id, status, external_id, key, is_test, event, headers, body_hash, error, filter_reason, targets)
    VALUES (delivery, e.environment_id, e.id, outcome, came ->> 'externalId', came ->> 'key', CAST(came ->> 'isTest' AS boolean), came -> 'event', came -> 'headers', came ->> 'bodyHash', problem,
      CASE WHEN outcome = 'unmatched' AND cardinality(results) = 0 THEN 'no live waiter matched'
        WHEN outcome IN ('unmatched', 'filtered') THEN CASE cardinality(results) WHEN 0 THEN 'the endpoint has no subscribers' WHEN 1 THEN COALESCE(results[1] ->> 'reason', 'filtered')
          ELSE (SELECT string_agg((r ->> 'id') || ': ' || COALESCE(r ->> 'reason', 'filtered'), '; ' ORDER BY n) FROM unnest(results) WITH ORDINALITY AS l (r, n)) END END,
      array_to_json(results));
    first := delivery;
  END IF;

  RETURN CASE came ->> 'accepted' WHEN 'nothing' THEN CAST((came ->> 'status', 'application/json', '') AS answer) WHEN 'empty' THEN CAST((came ->> 'status', 'text/plain', '') AS answer)
    ELSE CAST((came ->> 'status', 'application/json', json_build_object('received', true, 'deliveryId', first)) AS answer) END;
END
$$;

-- Keeps the secret of an address. The one it takes the place of stays good for as long as asked. `shown` is one we made.
CREATE FUNCTION set_webhook_secret(environment text, named text, sealed text, mark text, previous_seconds integer, shown text) RETURNS json LANGUAGE sql AS $$
  UPDATE webhook_endpoints e SET secret_sealed = sealed, secret_mark = mark, captured_at = NULL, updated_at = now(),
    previous_sealed = CASE WHEN previous_seconds > 0 THEN CASE WHEN e.secret_mark = mark THEN e.previous_sealed ELSE e.secret_sealed END END,
    previous_until = CASE WHEN previous_seconds > 0 THEN CASE WHEN e.secret_mark = mark THEN e.previous_until WHEN e.secret_sealed IS NOT NULL THEN now() + make_interval(secs => previous_seconds) END END
  WHERE e.id = (find_webhook(environment, named)).id
  RETURNING present_members(json_build_object('id', e.id, 'secretSet', true, 'secret', shown, 'previousSecretExpiresAt', iso(e.previous_until)))
$$;

-- Makes a token that an event completes, or gives the one its idempotency key made before. `asked` is what
-- webhooks/prepare-waiter@1 read; `refused` in it is said of an address that is there.
CREATE FUNCTION add_webhook_waiter(environment text, named text, waiter text, asked json, origin text) RETURNS answer LANGUAGE plpgsql AS $$
DECLARE
  e webhook_endpoints;
  there waitpoints;
  held webhook_waiters;
  until timestamptz := CAST(asked ->> 'expiresAt' AS timestamptz);
  key text := 'webhook-waiter:' || COALESCE(asked ->> 'idempotencyKey', waiter);
BEGIN
  IF asked -> 'refusedFirst' IS NOT NULL THEN RETURN as_json(422, asked -> 'refusedFirst'); END IF;
  SELECT * INTO e FROM webhook_endpoints WHERE id = (find_webhook(environment, named)).id FOR NO KEY UPDATE;
  IF e.id IS NULL OR NOT is_active(e) THEN
    RETURN as_json(404, json_build_object('error', format('No active webhook endpoint "%s" in this environment''s current deployment', named), 'code', 'webhook_endpoint_not_found'));
  END IF;
  IF asked -> 'refused' IS NOT NULL THEN RETURN as_json(422, asked -> 'refused'); END IF;

  UPDATE waitpoints SET idempotency_key = NULL WHERE environment_id = environment AND idempotency_key = key AND idempotency_expires_at <= now();
  SELECT * INTO there FROM waitpoints WHERE environment_id = environment AND idempotency_key = key;
  SELECT * INTO held FROM webhook_waiters WHERE id = there.id;
  IF there.id IS NOT NULL AND held.endpoint_id IS DISTINCT FROM e.id OR held.id IS NOT NULL AND (held.shape, held.wanted, held.filter) IS DISTINCT FROM (asked ->> 'shape', asked ->> 'wanted', asked ->> 'filter') THEN
    RETURN as_json(422, '{"error":"this idempotency key already created a waiter on a different endpoint or with a different match or filter","code":"invalid_request"}');
  END IF;
  IF there.id IS NULL THEN
    -- The limits of the original: what waits in an environment, at an address, and in how many ways.
    IF (SELECT count(*) FROM (SELECT FROM webhook_waiters w WHERE w.environment_id = environment AND w.ended_at IS NULL AND w.expires_at > now() LIMIT 1000000) l) >= 1000000 THEN
      RETURN as_json(422, '{"error":"the environment already has 1000000 live waiters","code":"webhook_waiter_limit","reason":"environment_limit"}');
    ELSIF (SELECT count(*) FROM webhook_waiters w WHERE w.endpoint_id = e.id AND w.ended_at IS NULL AND w.expires_at > now()) >= 10000 THEN
      RETURN as_json(422, '{"error":"the endpoint already has 10000 live waiters","code":"webhook_waiter_limit","reason":"endpoint_limit"}');
    ELSIF asked ->> 'shape' <> 'url' AND (SELECT count(DISTINCT shape) FROM webhook_waiters w WHERE w.endpoint_id = e.id AND w.ended_at IS NULL AND w.expires_at > now() AND w.shape NOT IN ('url', asked ->> 'shape')) >= 25 THEN
      RETURN as_json(422, '{"error":"the endpoint already has 25 live match shapes","code":"webhook_waiter_limit","reason":"shape_limit"}');
    END IF;
    INSERT INTO waitpoints (id, environment_id, type, completes_at, idempotency_key, idempotency_expires_at, tags)
    VALUES (waiter, environment, 'MANUAL', until, key, CAST(asked ->> 'idempotencyExpiresAt' AS timestamptz), 'webhook:' || e.declared_id || ARRAY(SELECT json_array_elements_text(asked -> 'tags'))) RETURNING * INTO there;
    INSERT INTO webhook_waiters (id, environment_id, endpoint_id, shape, paths, wanted, filter, expires_at)
    VALUES (waiter, environment, e.id, asked ->> 'shape', ARRAY(SELECT json_array_elements_text(asked -> 'paths')), asked ->> 'wanted', asked ->> 'filter', until);
  END IF;
  RETURN as_json(200, present_members(json_build_object('id', there.id, 'url', CASE WHEN asked ->> 'shape' = 'url' THEN webhook_url(e, origin) || '/w/' || there.id || '.' || left(there.callback_key, 24) END,
    'expiresAt', iso(there.completes_at), 'isCached', there.id <> waiter)));
END
$$;

-- Ends a wait for an event with an error, unless an event has it already.
CREATE FUNCTION cancel_webhook_waiter(environment text, waiter text) RETURNS answer LANGUAGE plpgsql AS $$
DECLARE
  w webhook_waiters;
BEGIN
  PERFORM FROM waitpoints WHERE id = waiter AND environment_id = environment FOR NO KEY UPDATE;
  SELECT * INTO w FROM webhook_waiters WHERE id = waiter AND environment_id = environment;
  IF w.id IS NULL THEN RETURN as_json(404, '{"error":"Waiter not found"}'); END IF;
  IF w.delivery_id IS NOT NULL THEN RETURN as_json(200, json_build_object('cancelled', false, 'reason', 'too_late', 'deliveryId', w.delivery_id)); END IF;
  UPDATE webhook_waiters SET ended_at = now() WHERE id = w.id AND ended_at IS NULL;
  UPDATE waitpoints SET completed_at = now(), output = '{"name":"WebhookWaiterCancelledError","message":"The webhook waiter was cancelled"}', output_type = 'application/json', output_is_error = true
  WHERE id = w.id AND completed_at IS NULL;
  RETURN as_json(200, '{"cancelled":true}');
END
$$;
