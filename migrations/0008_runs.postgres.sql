CREATE FUNCTION new_id(prefix text) RETURNS text LANGUAGE sql VOLATILE AS $$
  SELECT prefix || replace(CAST(gen_random_uuid() AS text), '-', '')
$$;

-- When a worker last asked for runs. A schedule starts none in a development environment whose worker went away.
ALTER TABLE environments ADD COLUMN worker_seen_at timestamptz;

-- One version of a project's code, as the CLI registered it, and the tasks it holds. A run is taken for one worker.
CREATE TABLE workers (
  id text PRIMARY KEY DEFAULT new_id('worker_'),
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  version text NOT NULL,
  content_hash text NOT NULL,
  sdk_version text NOT NULL,
  cli_version text,
  runtime text,
  runtime_version text,
  -- False while its image is still being deployed.
  ready boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (environment_id, version)
);
CREATE INDEX workers_newest ON workers (environment_id, created_at DESC);
-- The version a run gets when it asks for none: the newest in development, the promoted one elsewhere.
ALTER TABLE environments ADD COLUMN current_worker_id text REFERENCES workers (id) ON DELETE SET NULL;

CREATE TABLE worker_tasks (
  worker_id text NOT NULL REFERENCES workers (id) ON DELETE CASCADE,
  task text NOT NULL,
  file_path text NOT NULL,
  export_name text,
  queue text NOT NULL,
  -- The limits its runs hold, as in runs.
  limits jsonb NOT NULL DEFAULT '[]',
  retry jsonb,
  max_duration_seconds integer,
  machine text,
  ttl text,
  ttl_seconds integer,
  trigger_source text NOT NULL DEFAULT 'STANDARD',
  -- The schedule its code holds, if any.
  schedule jsonb,
  -- When the window of a buffered task closes: {"maxItems", "maxDelay"}.
  buffer jsonb,
  -- What the code of an agent says of itself: {"type", "versionSkew", "turnHandover"}.
  agent jsonb,
  description text,
  -- The JSON schema of what it takes.
  payload_schema jsonb,
  -- The queue as the code writes it.
  queue_config jsonb,
  PRIMARY KEY (worker_id, task)
);

-- A queue lets at most `concurrency_limit` of its runs go on at once, counted per concurrency key; null leaves only the
-- environment's own limit. VIRTUAL is the queue every task has; NAMED is one the project declared.
-- Where runs wait, and the limits runs share: a limit with a name is a queue called limit/<name> that nothing waits in,
-- and limit/task/<id> the own limit of a task that waits in a queue of others.
CREATE TABLE queues (
  id text PRIMARY KEY DEFAULT new_id('queue_'),
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  name text NOT NULL,
  type text NOT NULL CHECK (type IN ('VIRTUAL', 'NAMED')),
  -- How many go on at once for each concurrency key, and for all keys together: as the code says, and as a person set it since.
  concurrency_limit integer CHECK (concurrency_limit >= 0),
  total_limit integer CHECK (total_limit >= 0),
  limit_override integer CHECK (limit_override >= 0),
  limit_override_percent numeric,
  limit_overridden_at timestamptz,
  total_override integer CHECK (total_override >= 0),
  total_overridden_at timestamptz,
  -- Its limits come from the `concurrency` of its task: people see and change them as a limit, not as a queue.
  of_task boolean NOT NULL DEFAULT false,
  paused boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (environment_id, name)
);
-- One key of a queue or limit that has another limit for a while.
CREATE TABLE queue_key_limits (
  queue_id text NOT NULL REFERENCES queues (id) ON DELETE CASCADE,
  key text NOT NULL,
  concurrency_limit integer NOT NULL CHECK (concurrency_limit >= 0),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (queue_id, key)
);

-- A key the CLI works with for a while, in place of the environment's own.
CREATE TABLE session_keys (
  key_hash text PRIMARY KEY,
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  scopes text[] NOT NULL, -- what it opens, like write:deployments
  expires_at timestamptz NOT NULL
);

-- Runs triggered together: the batch is made first, its items arrive in one or more calls, and once all of them are
-- here (sealed_at) their runs are made. resume_parent: the parent waits until every run of the batch ends.
CREATE TABLE batches (
  id text PRIMARY KEY,
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PROCESSING', 'COMPLETED', 'PARTIAL_FAILED', 'ABORTED')),
  run_count integer NOT NULL CHECK (run_count > 0),
  received_count integer NOT NULL DEFAULT 0,
  -- Items whose run has not ended; at zero the batch is over.
  open_count integer NOT NULL,
  idempotency_key text,
  -- The key and the tasks it was sent for: the same key with other tasks is another batch.
  idempotency_scope text,
  parent_run_id text,
  resume_parent boolean NOT NULL DEFAULT false,
  -- The span it was sent from, and whether its runs only point to it and begin traces of their own.
  traceparent text,
  as_link boolean NOT NULL DEFAULT false,
  -- What started its runs, as in runs.
  source text NOT NULL DEFAULT 'api',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sealed_at timestamptz,
  UNIQUE (environment_id, idempotency_scope)
);
CREATE INDEX batches_unsealed ON batches (created_at) WHERE sealed_at IS NULL AND status = 'PENDING';

CREATE TABLE batch_items (
  batch_id text NOT NULL REFERENCES batches (id) ON DELETE CASCADE,
  index integer NOT NULL,
  -- What runs/trigger makes the run from.
  item jsonb NOT NULL,
  run_id text,
  PRIMARY KEY (batch_id, index)
);
CREATE INDEX batch_items_run ON batch_items (run_id) WHERE run_id IS NOT NULL;

-- A task run (ADR 0001). `execution_status` is where the engine has it and `status` what the API shows for it. A
-- statement that moves a run sets `snapshot_id = DEFAULT`; 0009 checks the move, fills in what follows from it and
-- keeps a snapshot. The next caller names the snapshot it saw, so a late one changes nothing.
-- Who runs deployed code: a supervisor asks for runs, starts a runner for each and speaks for it. The supervisors of a
-- group share its tokens and take the runs of one region, which has the group's name.
CREATE TABLE worker_groups (
  id text PRIMARY KEY DEFAULT new_id('group_'),
  name text NOT NULL UNIQUE,
  description text,
  hidden boolean NOT NULL DEFAULT false,
  cloud_provider text,
  location text,
  region text,
  static_ips text,
  -- Where the runs of a project that chose no region go: the first group made.
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- When one of its supervisors last said it was there.
  seen_at timestamptz
);
CREATE UNIQUE INDEX worker_groups_default ON worker_groups (is_default) WHERE is_default;
ALTER TABLE projects ADD default_group_id text REFERENCES worker_groups (id) ON DELETE SET NULL;

-- A token that was replaced still opens its group until `previous_until`, so its supervisors can be given the new one with
-- no stop. A child token speaks for the runs of its group and takes none.
CREATE TABLE worker_group_tokens (
  id text PRIMARY KEY DEFAULT new_id('group_token_'),
  group_id text NOT NULL REFERENCES worker_groups (id) ON DELETE CASCADE,
  is_child boolean NOT NULL DEFAULT false,
  token_hash text NOT NULL UNIQUE,
  previous_hash text UNIQUE,
  previous_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((previous_hash IS NULL) = (previous_until IS NULL))
);
CREATE UNIQUE INDEX worker_group_tokens_main ON worker_group_tokens (group_id) WHERE NOT is_child;
CREATE INDEX worker_group_tokens_group ON worker_group_tokens (group_id);

-- The region of the runs that ask for none; null while there is no group.
CREATE FUNCTION default_region(environment text) RETURNS text LANGUAGE plpgsql STABLE AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT g.name FROM environments e JOIN projects p ON p.id = e.project_id JOIN worker_groups g ON g.id = p.default_group_id OR g.is_default
  WHERE e.id = environment ORDER BY g.id = p.default_group_id DESC NULLS LAST LIMIT 1
  );
END
$$;

-- Why nobody can send runs to a region, or null.
CREATE FUNCTION region_unknown(wanted text) RETURNS text LANGUAGE plpgsql STABLE AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT CASE WHEN g.id IS NULL THEN format('The region you specified doesn''t exist ("%s").', wanted)
    WHEN g.hidden THEN format('The region you specified isn''t available to you ("%s").', wanted) END
  FROM (VALUES (NULLIF(wanted, ''))) w (name) LEFT JOIN worker_groups g USING (name) WHERE w.name IS NOT NULL
  );
END
$$;

-- The same for the runs of an environment. The code of a development one runs where `trigger dev` is.
CREATE FUNCTION region_problem(environment text, wanted text) RETURNS text LANGUAGE plpgsql STABLE AS $$
#variable_conflict use_column
BEGIN
  RETURN (SELECT region_unknown(wanted) FROM environments WHERE id = environment AND type <> 'DEVELOPMENT');
END
$$;

CREATE TABLE runs (
  id text PRIMARY KEY,
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  task text NOT NULL,
  execution_status text NOT NULL CHECK (execution_status IN ('RUN_CREATED', 'DELAYED', 'QUEUED', 'PENDING_EXECUTING', 'EXECUTING',
    'EXECUTING_WITH_WAITPOINTS', 'SUSPENDED', 'PENDING_CANCEL', 'FINISHED')),
  status text NOT NULL CHECK (status IN ('PENDING_VERSION', 'DELAYED', 'QUEUED', 'DEQUEUED', 'EXECUTING', 'WAITING',
    'COMPLETED', 'CANCELED', 'FAILED', 'CRASHED', 'SYSTEM_FAILURE', 'EXPIRED', 'TIMED_OUT')),
  snapshot_id text NOT NULL DEFAULT new_id('snapshot_'),
  -- Why it is where it is.
  note text NOT NULL,
  payload text,
  payload_type text NOT NULL,
  metadata text,
  metadata_type text NOT NULL DEFAULT 'application/json',
  -- What it was started with, once its code changed it: {"data", "type"}.
  first_metadata json,
  output text,
  output_type text,
  error json,
  -- The last attempt that failed and is tried again; with its error when its worker died before it could tell.
  failed_attempt integer NOT NULL DEFAULT 0,
  lost_error json,
  tags text[] NOT NULL DEFAULT '{}',
  -- The names of the streams it writes.
  streams text[] NOT NULL DEFAULT '{}',
  -- The actions over many runs that it was part of, or that made it (0030).
  bulk_actions text[] NOT NULL DEFAULT '{}',
  queue text NOT NULL,
  concurrency_key text,
  -- The limits it holds next to those of its queue: [{"queue": "limit/<name>", "concurrencyKey"?: one of its own}].
  limits jsonb NOT NULL DEFAULT '[]',
  priority_ms integer NOT NULL DEFAULT 0,
  -- A queued run is taken from this time on, the earliest first: when it was queued minus its priority, or its next try.
  ready_at timestamptz,
  -- When something must happen to the run with nobody calling: its delay or its TTL ends, or its worker went silent.
  due_at timestamptz,
  delayed_until timestamptz,
  ttl text,
  ttl_seconds integer,
  expires_at timestamptz,
  -- The version of the code it asked for, and the worker that has it.
  locked_version text,
  -- The deployment it asked for by its caller's own name for it. With no version yet, none of that name is there.
  external_deployment_id text,
  worker_id text REFERENCES workers (id) ON DELETE SET NULL,
  attempt integer NOT NULL DEFAULT 0,
  max_attempts integer,
  -- How many times it was taken and never started.
  lost_starts integer NOT NULL DEFAULT 0,
  max_duration_seconds integer,
  machine text,
  -- The saved runner of a suspended run, until it goes on in one made from it.
  checkpoint json,
  is_test boolean NOT NULL DEFAULT false,
  trigger_function text NOT NULL,
  -- What started it (api, sdk, cli, mcp, dashboard, schedule, webhook, session, buffer), and the first run above it.
  trigger_source text NOT NULL DEFAULT 'api',
  root_trigger_source text NOT NULL DEFAULT 'api',
  task_kind text NOT NULL DEFAULT 'STANDARD',
  -- The window of a buffered task it is the run of, as its worker is told.
  buffer jsonb,
  idempotency_key text,
  -- The key as its caller wrote it, which the SDK sends hashed, and what it is unique in: {"key", "scope"}.
  idempotency_options json,
  parent_id text REFERENCES runs (id) ON DELETE SET NULL,
  root_id text,
  depth integer NOT NULL DEFAULT 0,
  replayed_from text,
  batch_id text REFERENCES batches (id) ON DELETE SET NULL,
  schedule_id text,
  -- The group that takes it; null in development, and when it was made before there was a group.
  region text,
  -- Its own span goes under the one that started it, and begins a trace unless who started it waits for it.
  trace_id text NOT NULL DEFAULT new_id(''),
  span_id text NOT NULL DEFAULT left(new_id(''), 16),
  parent_span_id text,
  duration_ms integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  -- Whether the process of the last attempt was up already.
  is_warm_start boolean,
  finished_at timestamptz
);
CREATE INDEX runs_newest ON runs (environment_id, created_at DESC, id DESC);
CREATE INDEX runs_batch ON runs (batch_id) WHERE batch_id IS NOT NULL;
CREATE INDEX runs_schedule ON runs (schedule_id, created_at DESC) WHERE schedule_id IS NOT NULL;
CREATE INDEX runs_parent ON runs (parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX runs_ready ON runs (environment_id, queue, COALESCE(concurrency_key, ''), ready_at) WHERE execution_status = 'QUEUED';
-- Which environments have runs waiting for a region.
CREATE INDEX runs_region ON runs (COALESCE(region, ''), environment_id) WHERE execution_status = 'QUEUED';
CREATE INDEX runs_going ON runs (environment_id, queue) WHERE execution_status IN ('PENDING_EXECUTING', 'EXECUTING', 'EXECUTING_WITH_WAITPOINTS');
CREATE INDEX runs_limits ON runs USING gin (limits jsonb_path_ops) WHERE execution_status = 'QUEUED' AND limits <> '[]';
CREATE INDEX runs_due ON runs (due_at) WHERE due_at IS NOT NULL;
CREATE INDEX runs_trace ON runs (trace_id);
CREATE INDEX runs_parent_span ON runs (parent_span_id) WHERE parent_span_id IS NOT NULL;
CREATE INDEX runs_parked ON runs (environment_id, task) WHERE execution_status = 'RUN_CREATED';

CREATE TABLE run_snapshots (
  id text PRIMARY KEY,
  run_id text NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  number bigint GENERATED ALWAYS AS IDENTITY,
  execution_status text NOT NULL,
  description text NOT NULL,
  attempt integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX run_snapshots_run ON run_snapshots (run_id, number);

-- Something a run can wait for: the end of a run or of a batch, a time, or a token completed from outside, whose
-- `completes_at` is its timeout.
CREATE TABLE waitpoints (
  id text PRIMARY KEY DEFAULT new_id('waitpoint_'),
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('RUN', 'BATCH', 'DATETIME', 'MANUAL')),
  run_id text UNIQUE REFERENCES runs (id) ON DELETE CASCADE,
  batch_id text UNIQUE REFERENCES batches (id) ON DELETE CASCADE,
  completes_at timestamptz,
  completed_at timestamptz,
  output text,
  output_type text,
  output_is_error boolean NOT NULL DEFAULT false,
  idempotency_key text,
  idempotency_expires_at timestamptz,
  -- Completes the token from its URL, with no other key.
  callback_key text NOT NULL DEFAULT new_id('') || new_id(''),
  tags text[] NOT NULL DEFAULT '{}',
  -- The stream it waits for the next part of: `<run>/<name>` for what is sent to a run, or the id of a session's stream.
  stream text,
  -- Its output says the number and the name of that part too.
  as_record boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (environment_id, idempotency_key)
);
CREATE INDEX waitpoints_due ON waitpoints (completes_at) WHERE completed_at IS NULL AND completes_at IS NOT NULL;
CREATE INDEX waitpoints_stream ON waitpoints (stream) WHERE completed_at IS NULL AND stream IS NOT NULL;

-- A run waits until all its waitpoints without `resumed_in` are complete; then that is the snapshot it went on in, or `never` when its attempt ended first.
CREATE TABLE run_waits (
  run_id text NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  number bigint GENERATED ALWAYS AS IDENTITY,
  waitpoint_id text NOT NULL REFERENCES waitpoints (id) ON DELETE CASCADE,
  resumed_in text,
  PRIMARY KEY (run_id, number)
);
CREATE INDEX run_waits_open ON run_waits (waitpoint_id) WHERE resumed_in IS NULL;

-- What the code of the runs did: the spans and logs its exporter sends, plus the few the server adds. The span of a run
-- itself is never here: it is read from the run. One table per day, so the oldest go away at once (keep_run_events), and
-- nothing refers to it, so writing costs no lookup.
CREATE TABLE run_events (
  environment_id text NOT NULL,
  trace_id text NOT NULL,
  span_id text NOT NULL,
  parent_id text,
  run_id text NOT NULL,
  -- UNSPECIFIED: only adds its events to the span with that id.
  kind text NOT NULL,
  level text NOT NULL,
  message text NOT NULL,
  -- In nanoseconds, as the exporter counts.
  started_ns bigint NOT NULL,
  duration_ns bigint NOT NULL DEFAULT 0,
  is_partial boolean NOT NULL DEFAULT false,
  is_error boolean NOT NULL DEFAULT false,
  attempt integer,
  properties json,
  style json,
  events json,
  -- A wait for a run that was already there: the span ends when that run does, and then belongs to whoever waited.
  waits_for text,
  waiting text,
  created_at timestamptz NOT NULL DEFAULT now()
) PARTITION BY RANGE (created_at);
CREATE INDEX run_events_span ON run_events (trace_id, span_id);
CREATE INDEX run_events_run ON run_events (run_id);
CREATE TABLE run_events_other PARTITION OF run_events DEFAULT;

-- The children of a canceled run, until the engine's clock cancels them too.
CREATE TABLE run_cancellations (
  run_id text PRIMARY KEY REFERENCES runs (id) ON DELETE CASCADE
);

-- Which run a key gives back until it expires. A run that fails or expires frees its key; a canceled one keeps it.
CREATE TABLE idempotency_keys (
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  task text NOT NULL,
  key text NOT NULL,
  run_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (environment_id, task, key)
);

-- pg_input_is_valid, which Postgres 14 and 15 lack.
CREATE FUNCTION is_json(said text) RETURNS boolean LANGUAGE plpgsql IMMUTABLE STRICT AS $$
BEGIN
  RETURN CAST(said AS json) IS NOT NULL;
EXCEPTION WHEN invalid_text_representation OR untranslatable_character THEN RETURN false;
END
$$;

CREATE FUNCTION milliseconds(at timestamptz) RETURNS bigint LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
#variable_conflict use_column
BEGIN
  RETURN CAST(floor(extract(epoch FROM at) * 1000) AS bigint);
END
$$;

-- A JSON object without its null members, keeping the text of the others as it was stored.
CREATE FUNCTION present_members(o json) RETURNS json LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT CAST('{' || COALESCE(string_agg(CAST(to_json(key) AS text) || ':' || CAST(value AS text), ','), '') || '}' AS json)
  FROM json_each(o) WHERE json_typeof(value) <> 'null'
  );
END
$$;

-- A stored value as the API shows it: JSON as JSON, superjson without its type notes, text as text.
CREATE FUNCTION shown_value(data text, type text) RETURNS json LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT CASE type
    WHEN 'application/json' THEN CAST(data AS json)
    WHEN 'application/super+json' THEN CAST(data AS json) -> 'json'
    -- Only where it is; who shows it signs an address for it.
    WHEN 'application/store' THEN NULL
    -- The items of a window, each in its own type.
    WHEN 'application/x-trigger-buffer+json' THEN (SELECT COALESCE(json_agg(CASE WHEN i ->> 'dataType' = 'application/store' THEN to_json('[stored item: ' || (i ->> 'data') || ']') ELSE shown_value(i ->> 'data', i ->> 'dataType') END ORDER BY place), '[]')
      FROM json_array_elements(CAST(data AS json) -> 'items') WITH ORDINALITY AS l (i, place))
    ELSE to_json(data)
  END
  );
END
$$;
