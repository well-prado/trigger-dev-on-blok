-- The screens of the webhooks that come in: their addresses, what came to each, and what waits there.
CREATE OR REPLACE FUNCTION dashboard_root(person text, origin text, timezone text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object(
    'user', dashboard_user(person), 'isViewingAsUser', false, 'adminDashboardEnabled', false,
    'features', '{"isManagedCloud":false,"hasPrivateConnections":false,"webhooksEnabled":true,"logsAvailable":false,"isMcpServerEnabled":false,"queueMetricsQueryTables":false,"queueMetricsEnabled":false,"alertsConfigured":false}'::json,
    'appEnv', 'production', 'appOrigin', origin, 'apiOrigin', origin, 'dashboardAgentBaseUrl', origin, 'triggerCliTag', '4.9.10', 'timezone', COALESCE(timezone, 'UTC'),
    'showThemeSwitcher', person IS NOT NULL,
    'iconContrast', COALESCE(p.said -> 'iconContrast', 'false'), 'underlineLinks', COALESCE(p.said -> 'underlineLinks', 'false'),
    'themePreference', COALESCE(p.said ->> 'theme', 'dark'),
    'systemThemes', json_build_object('light', COALESCE(p.said ->> 'systemLightTheme', 'light'), 'dark', COALESCE(p.said ->> 'systemDarkTheme', 'dark')),
    'themeContrast', COALESCE(p.said -> 'contrast', '0'))
  FROM (SELECT (SELECT preferences FROM dashboard_people WHERE user_id = person) AS said) p
$$;

-- What a waiting run asked of the event, for a person to read: `wanted` is only its hash.
ALTER TABLE webhook_waiters ADD COLUMN match json;
-- As in 0032, and it keeps `match`.
CREATE OR REPLACE FUNCTION add_webhook_waiter(environment text, named text, waiter text, asked json, origin text) RETURNS answer LANGUAGE plpgsql AS $$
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
    INSERT INTO webhook_waiters (id, environment_id, endpoint_id, shape, paths, wanted, filter, expires_at, match)
    VALUES (waiter, environment, e.id, asked ->> 'shape', ARRAY(SELECT json_array_elements_text(asked -> 'paths')), asked ->> 'wanted', asked ->> 'filter', until, asked -> 'match');
  END IF;
  RETURN as_json(200, present_members(json_build_object('id', there.id, 'url', CASE WHEN asked ->> 'shape' = 'url' THEN webhook_url(e, origin) || '/w/' || there.id || '.' || left(there.callback_key, 24) END,
    'expiresAt', iso(there.completes_at), 'isCached', there.id <> waiter)));
END
$$;

-- Where the page of a task is, by its kind; the runs of one the current version no longer has.
CREATE OR REPLACE FUNCTION task_path(environment text, wanted text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT environment_path(environment) || COALESCE((SELECT CASE trigger_source(t.trigger_source) WHEN 'SCHEDULED' THEN '/tasks/scheduled/' WHEN 'WEBHOOK' THEN '/webhooks/' WHEN 'AGENT' THEN '/runs?tasks=' ELSE '/tasks/standard/' END || url_encoded(t.task)
    FROM worker_tasks t WHERE t.worker_id = current_worker(environment) AND t.task = wanted), '/runs?tasks=' || url_encoded(wanted) || '&rootOnly=false')
$$;

-- When an event was settled: one that nobody wanted never was.
CREATE FUNCTION processed_at(d webhook_deliveries) RETURNS timestamptz LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN d.status <> 'filtered' THEN d.created_at END $$;
-- As in 0032, but for that.
CREATE OR REPLACE FUNCTION delivery_shown(d webhook_deliveries, listed boolean) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN listed THEN brief ELSE joined_members(brief, json_build_object('idempotencyKey', d.key, 'event', d.event, 'headers', d.headers, 'rawBodyHash', d.body_hash,
    'error', d.error, 'filterReason', d.filter_reason, 'targets', d.targets, 'updatedAt', iso(d.created_at))) END
  FROM webhook_endpoints e CROSS JOIN LATERAL (SELECT json_build_object('id', d.id, 'endpoint', json_build_object('id', e.id, 'declaredId', e.declared_id), 'status', d.status,
    'externalDeliveryId', d.external_id, 'isTest', d.is_test, 'createdAt', iso(d.created_at), 'processedAt', iso(processed_at(d))) AS brief) b
  WHERE e.id = d.endpoint_id
$$;

-- As in 0100, with the kind of task its version says.
CREATE OR REPLACE FUNCTION run_row(r runs, e environments, with_data boolean) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', substr(r.id, 5), 'number', 1, 'friendlyId', r.id, 'createdAt', iso(r.created_at), 'triggeredAt', iso(r.created_at), 'updatedAt', iso(r.updated_at),
    'startedAt', iso(r.started_at), 'delayUntil', iso(r.delayed_until), 'hasFinished', r.finished_at IS NOT NULL, 'finishedAt', iso(r.finished_at), 'isTest', r.is_test,
    'status', run_status(r), 'version', r.locked_version, 'taskIdentifier', r.task, 'spanId', r.span_id, 'isReplayable', true, 'isCancellable', r.finished_at IS NULL,
    'isPending', r.status IN ('QUEUED', 'PENDING_VERSION'), 'environment', json_build_object('id', e.id, 'type', e.type, 'slug', e.slug), 'idempotencyKey', r.idempotency_key, 'ttl', r.ttl,
    'expiredAt', CASE WHEN r.status = 'EXPIRED' THEN iso(r.finished_at) END, 'costInCents', 0, 'baseCostInCents', 0, 'usageDurationMs', COALESCE(r.duration_ms, 0),
    'tags', ARRAY(SELECT t FROM unnest(r.tags) t ORDER BY t COLLATE "und-x-icu"), 'depth', r.depth, 'rootTaskRunId', substr(r.root_id, 5),
    'metadata', CASE WHEN with_data THEN r.metadata END, 'metadataType', CASE WHEN with_data THEN r.metadata_type END,
    'payload', CASE WHEN with_data THEN r.payload END, 'payloadType', CASE WHEN with_data THEN r.payload_type END,
    'output', CASE WHEN with_data THEN r.output END, 'outputType', CASE WHEN with_data THEN r.output_type END,
    'machinePreset', r.machine, 'queue', queue_shown(r.queue), 'region', COALESCE(r.region, r.environment_id),
    'taskKind', run_kind(r), 'buffer', NULL,
    'latestReplay', (SELECT json_build_object('friendlyId', p.id, 'status', run_status(p)) FROM runs p
      WHERE p.replayed_from = r.id AND p.environment_id = r.environment_id AND p.created_at > now() - interval '14 days' ORDER BY p.created_at DESC LIMIT 1))
$$;

CREATE FUNCTION webhook_status(e webhook_endpoints) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN is_active(e) THEN 'ACTIVE' ELSE 'INACTIVE' END $$;

-- What the filters of a list hold, whether they came one by one or joined by commas.
CREATE FUNCTION asked_values(asked jsonb, field text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT array_agg(DISTINCT trim(one)) FROM unnest(asked_list(asked, field)) AS l (joined) CROSS JOIN LATERAL string_to_table(joined, ',') AS t (one) WHERE trim(one) <> ''
$$;

-- One page of the addresses of an environment, with what came to each in the last 24 hours. A cursor is the name of the
-- address at the edge of the page before.
CREATE FUNCTION webhooks_page(environment text, asked jsonb, origin text, size integer DEFAULT 50) RETURNS json LANGUAGE sql STABLE AS $$
  WITH q AS (
    SELECT NULLIF(asked ->> 'cursor', '') AS edge, COALESCE(asked ->> 'direction' = 'backward' AND asked ->> 'cursor' <> '', false) AS backward,
      asked_values(asked, 'subscribers') AS subscribers, asked_values(asked, 'sources') AS sources, lower(trim(COALESCE(asked ->> 'search', ''))) AS search,
      (SELECT array_agg(s) FROM unnest(asked_values(asked, 'statuses')) s WHERE s IN ('active', 'inactive', 'disabled')) AS statuses
  ), items AS (
    SELECT e.id, row_number() OVER (ORDER BY CASE WHEN q.backward THEN e.declared_id COLLATE "C" END DESC, e.declared_id COLLATE "C") AS place
    FROM q JOIN webhook_endpoints e ON e.environment_id = environment
    WHERE CASE WHEN e.turned_off_at IS NOT NULL THEN 'disabled' WHEN e.is_declared THEN 'active' ELSE 'inactive' END = ANY (COALESCE(q.statuses, '{active}'))
      AND (q.sources IS NULL OR e.source = ANY (q.sources)) AND strpos(lower(e.declared_id), q.search) > 0
      AND (q.subscribers IS NULL OR EXISTS (SELECT FROM json_array_elements(e.targets) t WHERE t ->> 'id' = ANY (q.subscribers)))
      AND CASE WHEN q.edge IS NULL THEN true WHEN q.backward THEN e.declared_id COLLATE "C" < q.edge ELSE e.declared_id COLLATE "C" > q.edge END
    ORDER BY place LIMIT size + 1
  ), page AS (
    SELECT e.* FROM items i JOIN webhook_endpoints e USING (id) WHERE i.place <= size
  ), hours AS (
    SELECT h FROM generate_series(date_trunc('hour', now(), 'UTC') - interval '23 hours', date_trunc('hour', now(), 'UTC'), interval '1 hour') h
  ), counted AS (
    SELECT d.endpoint_id, date_trunc('hour', d.created_at, 'UTC') AS h, upper(d.status) AS status, count(*) AS came, max(d.created_at) AS last FROM page p JOIN webhook_deliveries d ON d.endpoint_id = p.id
    WHERE d.created_at >= date_trunc('hour', now(), 'UTC') - interval '23 hours' GROUP BY 1, 2, 3
  )
  SELECT json_build_object(
    'endpoints', COALESCE((SELECT json_agg(json_build_object('id', p.id, 'friendlyId', p.id, 'opaqueId', p.opaque_id, 'declaredId', p.declared_id, 'tenantId', NULL, 'externalRef', NULL, 'source', p.source,
      'status', CASE WHEN p.turned_off_at IS NOT NULL THEN 'DISABLED' ELSE webhook_status(p) END, 'hasSigningSecret', p.secret_sealed IS NOT NULL, 'ingestUrl', webhook_url(p, origin)) ORDER BY p.declared_id COLLATE "C") FROM page p), '[]'),
    'activity', COALESCE((SELECT json_object_agg(p.id, json_build_object('lastDeliveryAt', iso((SELECT max(c.last) FROM counted c WHERE c.endpoint_id = p.id)),
      'buckets', (SELECT json_agg(COALESCE((SELECT jsonb_object_agg(c.status, c.came) FROM counted c WHERE c.endpoint_id = p.id AND c.h = hours.h), '{}')
        || jsonb_build_object('date', iso(hours.h), 'total', (SELECT COALESCE(sum(c.came), 0) FROM counted c WHERE c.endpoint_id = p.id AND c.h = hours.h)) ORDER BY hours.h) FROM hours))) FROM page p), '{}'),
    'pagination', cursors(asked, (SELECT count(*) FROM items), size, (SELECT min(declared_id COLLATE "C") FROM page), (SELECT max(declared_id COLLATE "C") FROM page)),
    'filterOptions', json_build_object(
      'subscribers', COALESCE((SELECT json_agg(DISTINCT t ->> 'id' ORDER BY t ->> 'id') FROM webhook_endpoints e CROSS JOIN json_array_elements(e.targets) t WHERE e.environment_id = environment), '[]'),
      'sources', COALESCE((SELECT json_agg(DISTINCT e.source ORDER BY e.source) FROM webhook_endpoints e WHERE e.environment_id = environment), '[]')),
    'hasFilters', COALESCE(q.subscribers, q.sources, q.statuses) IS NOT NULL OR q.search <> '', 'hasAnyEndpoints', EXISTS (SELECT FROM webhook_endpoints e WHERE e.environment_id = environment))
  FROM q
$$;

-- The time the pages of webhooks look at: the last 7 days unless another is asked for.
CREATE FUNCTION webhook_time(asked jsonb, OUT since timestamptz, OUT until timestamptz, OUT is_chosen boolean) LANGUAGE sql STABLE AS $$
  SELECT w.since, w.until, c.chosen FROM (SELECT COALESCE(NULLIF(asked ->> 'period', ''), NULLIF(asked ->> 'from', ''), NULLIF(asked ->> 'to', '')) IS NOT NULL AS chosen) c
  CROSS JOIN LATERAL asked_since(CASE WHEN c.chosen THEN asked ELSE '{"period": "7d"}' END) w
$$;

-- The events that came to some addresses and pass the filters of the page.
CREATE FUNCTION asked_deliveries(environment text, endpoints text[], asked jsonb, since timestamptz, until timestamptz) RETURNS SETOF webhook_deliveries LANGUAGE sql STABLE AS $$
  SELECT d.* FROM webhook_deliveries d CROSS JOIN (
    SELECT (SELECT array_agg(lower(s)) FROM unnest(asked_values(asked, 'statuses')) s WHERE s IN ('SUCCEEDED', 'FAILED', 'PROCESSING', 'PENDING', 'FILTERED', 'UNMATCHED')) AS statuses,
      asked_values(asked, 'mode') AS modes, NULLIF(trim(asked ->> 'deliveryId'), '') AS named) q
  WHERE d.environment_id = environment AND d.endpoint_id = ANY (endpoints) AND d.created_at BETWEEN since AND until AND (q.statuses IS NULL OR d.status = ANY (q.statuses))
    AND (q.modes IS NULL OR ('live' = ANY (q.modes)) = ('test' = ANY (q.modes)) OR d.is_test = ('test' = ANY (q.modes))) AND (q.named IS NULL OR q.named IN (d.id, d.external_id))
$$;

-- One page of them, newest first. A cursor is the event at the edge of the page before, and counts only while the list is what the page shows.
CREATE FUNCTION deliveries_page(environment text, endpoints text[], asked jsonb, size integer DEFAULT 25) RETURNS json LANGUAGE sql STABLE AS $$
  WITH q AS (
    SELECT t.*, a.turned, NULLIF(a.turned ->> 'cursor', '') AS edge, COALESCE(a.turned ->> 'direction' = 'backward', false) AS backward
    FROM webhook_time(asked) t CROSS JOIN (SELECT CASE WHEN COALESCE(asked ->> 'tab', 'deliveries') = 'deliveries' THEN asked ELSE asked - 'cursor' END AS turned) a
  ), items AS (
    SELECT d.id, row_number() OVER (ORDER BY CASE WHEN q.backward THEN d.id COLLATE "C" END, d.id COLLATE "C" DESC) AS place
    FROM q CROSS JOIN LATERAL asked_deliveries(environment, endpoints, asked, q.since, q.until) d
    WHERE CASE WHEN q.edge IS NULL THEN true WHEN q.backward THEN d.id COLLATE "C" > q.edge ELSE d.id COLLATE "C" < q.edge END
    ORDER BY place LIMIT size + 1
  ), page AS (
    SELECT d.* FROM items i JOIN webhook_deliveries d USING (id) WHERE i.place <= size
  )
  SELECT json_build_object(
    'deliveries', COALESCE((SELECT json_agg(json_build_object('id', p.id, 'friendlyId', p.id, 'webhookEndpointId', p.endpoint_id, 'externalDeliveryId', p.external_id, 'status', upper(p.status), 'isTest', p.is_test,
      'errorMessage', p.error, 'createdAt', iso(p.created_at), 'processedAt', iso(processed_at(p))) ORDER BY p.id COLLATE "C" DESC) FROM page p), '[]'),
    'pagination', cursors(q.turned, (SELECT count(*) FROM items), size, (SELECT max(id COLLATE "C") FROM page), (SELECT min(id COLLATE "C") FROM page)),
    'filters', json_strip_nulls(json_build_object('from', milliseconds(read_date(NULLIF(asked ->> 'from', ''))), 'to', milliseconds(read_date(NULLIF(asked ->> 'to', ''))))),
    'hasFilters', q.is_chosen OR asked_values(asked, 'statuses') IS NOT NULL OR COALESCE(('live' = ANY (asked_values(asked, 'mode'))) <> ('test' = ANY (asked_values(asked, 'mode'))), false) OR COALESCE(trim(asked ->> 'deliveryId'), '') <> '')
  FROM q
$$;

-- How many came to some addresses in each stretch of the time asked for, by what became of them.
CREATE FUNCTION deliveries_chart(endpoints text[], asked jsonb) RETURNS json LANGUAGE sql STABLE AS $$
  WITH range AS (
    SELECT extract(epoch FROM GREATEST(t.since, LEAST(t.until, now()) - interval '1825 days')) AS since, extract(epoch FROM LEAST(t.until, now())) AS until FROM webhook_time(asked) t
  ), q AS (
    SELECT r.*, CAST(GREATEST(CASE WHEN r.until - r.since <= 86400 THEN 3600 WHEN r.until - r.since <= 604800 THEN 21600 ELSE 86400 END, ceil((r.until - r.since) / 400)) AS bigint) AS step FROM range r
  ), counted AS (
    SELECT floor(extract(epoch FROM d.created_at) / q.step) * q.step AS bar, d.status, count(*) AS came, max(d.created_at) AS last
    FROM q JOIN webhook_deliveries d ON d.endpoint_id = ANY (endpoints) AND d.created_at >= to_timestamp(q.since) AND d.created_at < to_timestamp(q.until) GROUP BY 1, 2
  ), bars AS (
    SELECT b.bar, COALESCE(sum(c.came) FILTER (WHERE c.status = 'succeeded'), 0) AS succeeded, COALESCE(sum(c.came) FILTER (WHERE c.status = 'failed'), 0) AS failed,
      COALESCE(sum(c.came) FILTER (WHERE c.status = 'filtered'), 0) AS filtered, COALESCE(sum(c.came) FILTER (WHERE c.status = 'unmatched'), 0) AS unmatched
    FROM q CROSS JOIN LATERAL generate_series(floor(q.since / q.step) * q.step, ceil(q.until / q.step) * q.step - q.step, q.step) AS b (bar) LEFT JOIN counted c ON c.bar = b.bar GROUP BY b.bar
  )
  SELECT json_build_object(
    'data', COALESCE((SELECT json_agg(json_build_object('bucket', CAST(bar AS bigint) * 1000, 'SUCCEEDED', succeeded, 'FAILED', failed, 'PROCESSING', 0, 'PENDING', 0, 'FILTERED', filtered, 'UNMATCHED', unmatched) ORDER BY bar) FROM bars), '[]'),
    'statuses', '["SUCCEEDED", "FAILED", "PROCESSING", "PENDING", "FILTERED", "UNMATCHED"]'::json,
    'totals', COALESCE((SELECT json_object_agg(upper(status), came) FROM (SELECT status, sum(came) AS came FROM counted GROUP BY 1) t), '{}'), 'lastDeliveryAt', iso((SELECT max(last) FROM counted)))
$$;

-- The addresses whose events a task gets.
CREATE FUNCTION webhooks_of_task(environment text, wanted text) RETURNS SETOF webhook_endpoints LANGUAGE sql STABLE AS $$
  SELECT e.* FROM webhook_endpoints e WHERE e.environment_id = environment AND EXISTS (SELECT FROM json_array_elements(e.targets) t WHERE t ->> 'type' = 'task' AND t ->> 'taskId' = wanted)
$$;

-- What the page of a task that webhooks start has more than that of another.
CREATE FUNCTION task_webhooks(environment text, wanted text, asked jsonb, origin text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object(
    'endpoints', COALESCE((SELECT json_agg(json_build_object('id', e.id, 'friendlyId', e.id, 'opaqueId', e.opaque_id, 'declaredId', e.declared_id, 'source', e.source, 'status', webhook_status(e), 'isDefault', true, 'tenantId', NULL,
      'hasSigningSecret', e.secret_sealed IS NOT NULL, 'filter', (SELECT t ->> 'filter' FROM json_array_elements(e.targets) t WHERE t ->> 'type' = 'task' AND t ->> 'taskId' = wanted LIMIT 1), 'ingestUrl', webhook_url(e, origin))
      ORDER BY e.declared_id) FROM webhooks_of_task(environment, wanted) e), '[]'),
    'deliveryActivity', deliveries_chart(l.ids, asked), 'deliveriesList', deliveries_page(environment, l.ids, asked))
  FROM (SELECT ARRAY(SELECT e.id FROM webhooks_of_task(environment, wanted) e) AS ids) l
$$;

-- The page of an address.
CREATE FUNCTION webhook_page(e webhook_endpoints, asked jsonb, origin text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('canCancelWaiters', true, 'canWrite', true,
    'endpoint', json_build_object('id', e.id, 'friendlyId', e.id, 'opaqueId', e.opaque_id, 'declaredId', e.declared_id, 'source', e.source, 'status', webhook_status(e), 'isDefault', true, 'tenantId', '', 'externalRef', '',
      'hasSigningSecret', e.secret_sealed IS NOT NULL, 'secretProvisioning', e.secret_provisioning, 'routingTargets', e.targets, 'verifierArtifact', e.verifier, 'metadata', e.metadata, 'createdAt', iso(e.created_at), 'updatedAt', iso(e.updated_at)),
    'ingestUrl', webhook_url(e, origin), 'routing', e.targets, 'verifier', e.verifier, 'hasVerifyToken', e.verifier -> 'getHandshake' IS NOT NULL AND e.verify_token_sealed IS NOT NULL,
    'deliveriesList', deliveries_page(e.environment_id, ARRAY[e.id], asked), 'deliveryActivity', deliveries_chart(ARRAY[e.id], asked),
    'waiters', json_build_object('waiters', COALESCE((SELECT json_agg(present_members(json_build_object('id', w.id, 'expiresAt', iso(w.expires_at), 'match', w.match, 'filter', w.filter)) ORDER BY w.expires_at, w.id)
        FROM (SELECT * FROM webhook_waiters x WHERE x.endpoint_id = e.id AND x.ended_at IS NULL AND x.expires_at > now() ORDER BY x.expires_at, x.id LIMIT 50) w), '[]'),
      'total', (SELECT count(*) FROM webhook_waiters x WHERE x.endpoint_id = e.id AND x.ended_at IS NULL AND x.expires_at > now())),
    'composerEndpoints', json_build_array(json_build_object('friendlyId', e.id, 'label', 'default', 'source', e.source, 'ingressUrl', webhook_url(e, origin), 'scheme', COALESCE(e.verifier #>> '{config,scheme}', 'hmac'),
      'hasSigningSecret', e.secret_sealed IS NOT NULL, 'handshake', e.verifier -> 'handshake')))
$$;

-- An event that came, as its page shows it.
CREATE FUNCTION delivery_page(d webhook_deliveries) RETURNS json LANGUAGE sql STABLE AS $$
  WITH ends AS (
    SELECT t, n, CASE WHEN r.id IS NOT NULL THEN json_build_object('friendlyId', r.id) END AS run, CASE WHEN s.id IS NOT NULL THEN json_build_object('friendlyId', s.id, 'externalId', s.external_id) END AS session,
      CASE t ->> 'type' WHEN 'waiter' THEN 'Waiters' WHEN 'task' THEN 'Task' ELSE CASE WHEN EXISTS (SELECT FROM json_array_elements(e.targets) o WHERE o ->> 'id' = t ->> 'id' AND o ->> 'deliverAs' = 'message') THEN 'Channel' ELSE 'Agent event' END END AS kind
    FROM json_array_elements(d.targets) WITH ORDINALITY AS l (t, n) JOIN webhook_endpoints e ON e.id = d.endpoint_id LEFT JOIN runs r ON r.id = t ->> 'runId' LEFT JOIN sessions s ON s.id = t ->> 'sessionId'
  )
  SELECT json_build_object('id', d.id, 'friendlyId', d.id, 'status', upper(d.status), 'isTest', d.is_test, 'externalDeliveryId', d.external_id, 'idempotencyKey', d.key, 'rawBodyHash', d.body_hash, 'parsedEvent', NULL, 'headers', d.headers,
    'errorMessage', d.error, 'filterReason', d.filter_reason, 'environmentType', n.type, 'createdAt', iso(d.created_at), 'updatedAt', iso(d.created_at), 'processedAt', iso(processed_at(d)),
    'run', (SELECT run FROM ends WHERE run IS NOT NULL ORDER BY n LIMIT 1), 'session', (SELECT session FROM ends WHERE run IS NOT NULL ORDER BY n LIMIT 1),
    'webhook', json_build_object('slug', e.declared_id, 'source', e.source, 'endpointFriendlyId', e.id),
    'targets', COALESCE((SELECT json_agg(joined_members(present_members(t), json_build_object('status', upper(t ->> 'status'), 'kind', kind, 'run', run, 'session', session)) ORDER BY n) FROM ends), '[]'))
  FROM webhook_endpoints e JOIN environments n ON n.id = e.environment_id WHERE e.id = d.endpoint_id
$$;

-- What a page that is open asks for again: how some events ended, and how many came since it was opened.
CREATE FUNCTION live_deliveries(environment text, asked jsonb) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT present_members(json_build_object(
    'deliveries', COALESCE((SELECT json_agg(json_build_object('friendlyId', d.id, 'status', upper(d.status), 'errorMessage', d.error, 'processedAt', iso(processed_at(d))) ORDER BY d.id DESC)
      FROM webhook_deliveries d WHERE d.environment_id = environment AND d.id = ANY (asked_values(asked, 'deliveryIds'))), '[]'),
    'count', CASE WHEN c.is_asked THEN (SELECT count(*) FROM (SELECT FROM asked_deliveries(environment, c.ids, asked, read_date(asked ->> 'since') + interval '1 millisecond', COALESCE(read_date(NULLIF(asked ->> 'to', '')), 'infinity')) LIMIT 100) l) END,
    'since', CASE WHEN c.is_asked THEN CAST(asked ->> 'since' AS bigint) END))
  FROM (SELECT asked ->> 'includeNewDeliveries' = 'true' AND asked ->> 'since' ~ '^\d{1,15}$' AS is_asked,
    ARRAY(SELECT e.id FROM webhook_endpoints e WHERE e.environment_id = environment AND CASE WHEN asked ->> 'webhookTask' <> '' THEN e.id IN (SELECT t.id FROM webhooks_of_task(environment, asked ->> 'webhookTask') t)
      WHEN asked_values(asked, 'webhookEndpointIds') IS NOT NULL THEN e.id = ANY (asked_values(asked, 'webhookEndpointIds')) ELSE true END) AS ids) c
$$;

-- Forgets the secret of an address, or that its provider sent it, or keeps what its provider must say to have it proven.
CREATE FUNCTION change_webhook_secret(endpoint text, what text, sealed text) RETURNS void LANGUAGE sql AS $$
  UPDATE webhook_endpoints SET updated_at = now(), captured_at = CASE WHEN what IN ('clear-secret', 'hide-captured-secret') THEN NULL ELSE captured_at END,
    secret_sealed = CASE WHEN what = 'clear-secret' THEN NULL ELSE secret_sealed END, secret_mark = CASE WHEN what = 'clear-secret' THEN NULL ELSE secret_mark END,
    previous_sealed = CASE WHEN what = 'clear-secret' THEN NULL ELSE previous_sealed END, previous_until = CASE WHEN what = 'clear-secret' THEN NULL ELSE previous_until END,
    verify_token_sealed = CASE WHEN what = 'generate-verify-token' THEN sealed ELSE verify_token_sealed END
  WHERE id = endpoint
$$;

-- What the dashboard tells a person who sent an event to an address, as `answer` told the provider: `came` is what
-- webhooks/receive@1 read and `problem` why it was refused. `path` is where the page of an event is, when it is to be opened.
CREATE FUNCTION webhook_sent(endpoint text, came json, problem text, answer answer, path text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT present_members(json_build_object('success', problem IS NULL, 'error', CASE problem WHEN 'no_secret' THEN 'This endpoint has no signing secret. Set one first.' ELSE problem END,
    'httpStatus', answer.status, 'responseBody', answer.body, 'deliveryId', d.id, 'deduplicated', CASE WHEN d.id <> came ->> 'id' THEN true END,
    'handshake', CASE WHEN problem IS NULL AND came -> 'answer' IS NOT NULL AND answer.body <> '' THEN true END, 'redirectTo', path || d.id))
  FROM (SELECT) one LEFT JOIN LATERAL (SELECT s.delivery_id AS id FROM webhook_seen s WHERE s.endpoint_id = endpoint AND s.key = came ->> 'gate') d ON true
$$;
