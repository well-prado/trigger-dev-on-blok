-- What the actions and the small questions of the dashboard's pages read and change.

-- Whether the environment is one of an organization the person belongs to: what they may act on by its id alone.
CREATE FUNCTION is_of_person(environment text, person text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM environments e JOIN organization_members m ON m.organization_id = e.organization_id AND m.user_id = person
    JOIN projects p ON p.id = e.project_id AND p.deleted_at IS NULL WHERE e.id = environment)
$$;

-- The address of an environment's pages.
CREATE FUNCTION environment_path(environment text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT format('/orgs/%s/projects/%s/env/%s', o.slug, p.slug, e.slug)
  FROM environments e JOIN projects p ON p.id = e.project_id JOIN organizations o ON o.id = p.organization_id WHERE e.id = environment
$$;

-- An environment to choose, as its menus show it: whose it is when it is another person's development one.
CREATE FUNCTION environment_choice(e environments, person text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', e.id, 'type', e.type, 'slug', e.slug, 'branchName', e.branch_name,
    'userName', CASE WHEN e.type = 'DEVELOPMENT' THEN (SELECT COALESCE(max(person_name(m.user_id)), 'Deleted') FROM organization_members m WHERE m.id = e.member_id HAVING COALESCE(max(m.user_id), '') <> person) END)
$$;

-- The environments of a project a run can go to: the branches, not what they come from, and only the person's own development ones.
CREATE FUNCTION environment_choices(project text, person text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT COALESCE(json_agg(environment_choice(e, person) ORDER BY environment_order(e.type), e.branch_name NULLS FIRST), '[]') FROM environments e
  WHERE e.project_id = project AND e.archived_at IS NULL AND (e.type <> 'PREVIEW' OR e.parent_id IS NOT NULL)
    AND (e.type <> 'DEVELOPMENT' OR EXISTS (SELECT 1 FROM organization_members m WHERE m.id = e.member_id AND m.user_id = person))
$$;

-- Where a project's runs can go, by name.
CREATE FUNCTION project_regions(project text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT COALESCE(json_agg(json_build_object('id', g.id, 'name', g.name, 'masterQueue', g.name, 'description', g.description, 'cloudProvider', g.cloud_provider, 'location', g.location,
    'staticIPs', g.static_ips, 'isDefault', g.id = COALESCE(p.default_group_id, (SELECT d.id FROM worker_groups d WHERE d.is_default)), 'isHidden', g.hidden, 'workloadType', 'CONTAINER') ORDER BY g.name), '[]')
  FROM projects p JOIN worker_groups g ON NOT g.hidden OR g.id = p.default_group_id WHERE p.id = project
$$;

-- Whether a version is the one that runs, one that was never promoted, or an older one.
CREATE FUNCTION version_standing(version text, current text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN version = current THEN 'current' WHEN version_order(version) > version_order(current) THEN 'not-promoted' ELSE 'older' END
$$;

-- What the pages keep of a queue: when it was put away (it is listed only when asked for) and who changed its limit.
CREATE TABLE dashboard_queues (
  queue_id text PRIMARY KEY REFERENCES queues (id) ON DELETE CASCADE,
  archived_at timestamptz,
  overridden_by text REFERENCES blok_auth_users (id) ON DELETE SET NULL
);

-- Why a queue cannot be put away now; null when it can.
CREATE FUNCTION archive_problem(environment text, queue text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN q.id IS NULL THEN json_build_object('archivable', false, 'reason', 'Queue not found')
    WHEN held.runs > 0 THEN json_build_object('archivable', false, 'activeRuns', held.runs, 'reason', CASE held.runs WHEN 1 THEN 'This queue has 1 run waiting or in progress. You can archive it once it''s finished.'
      ELSE format('This queue has %s runs waiting or in progress. You can archive it once they''ve finished.', held.runs) END)
    WHEN EXISTS (SELECT 1 FROM worker_tasks t WHERE t.worker_id = current_worker(environment) AND COALESCE(t.queue, 'task/' || t.task) = q.name)
      THEN json_build_object('archivable', false, 'reason', 'The current deployment still uses this queue. You can archive it once a deploy no longer declares it.')
    WHEN q.paused THEN json_build_object('archivable', false, 'reason', 'This queue is paused. Resume it before archiving, so no runs get stuck out of sight.')
    WHEN COALESCE(q.limit_override, q.concurrency_limit) = 0 THEN json_build_object('archivable', false, 'reason', 'This queue has a concurrency limit of 0. Raise or reset the limit before archiving.') END
  FROM (SELECT 1) one LEFT JOIN queues q ON q.id = queue AND q.environment_id = environment
  LEFT JOIN LATERAL (SELECT count(*) AS runs FROM runs r WHERE r.environment_id = environment AND r.queue = q.name AND r.finished_at IS NULL) held ON true
$$;

-- A queue or a named limit as the concurrency page shows it.
CREATE FUNCTION queue_row(q queues) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('id', q.id, 'name', regexp_replace(q.name, '^(task|limit)/', ''), 'type', CASE q.type WHEN 'NAMED' THEN 'custom' ELSE 'task' END, 'running', h.running, 'queued', h.queued, 'paused', q.paused,
    'releaseConcurrencyOnWaitpoint', true, 'version', v.version, 'concurrencyVersion', v.version, 'concurrencyLimit', CASE WHEN NOT q.of_task THEN per_key END, 'concurrencyLimitOverridePercent', q.limit_override_percent,
    'kind', CASE WHEN q.name LIKE 'limit/%' THEN 'limit' ELSE 'queue' END, 'archivedAt', iso(d.archived_at),
    'limits', jsonb_build_object('perKey', p.per_key_shown, 'total', CASE WHEN total IS NOT NULL THEN jsonb_build_object('current', total, 'base', CASE WHEN q.total_overridden_at IS NOT NULL THEN q.total_limit END, 'override', q.total_override,
      'overriddenAt', iso(q.total_overridden_at), 'running', h.running) END)) || CASE WHEN q.of_task THEN '{}' ELSE jsonb_build_object('concurrency', p.per_key_shown) END
  FROM count_holders(q, NULL) h CROSS JOIN LATERAL (SELECT CASE WHEN q.of_task THEN 'V2' ELSE 'V1' END AS version, COALESCE(q.limit_override, q.concurrency_limit) AS per_key, COALESCE(q.total_override, q.total_limit) AS total) v
  LEFT JOIN dashboard_queues d ON d.queue_id = q.id
  CROSS JOIN LATERAL (SELECT jsonb_build_object('current', per_key, 'base', CASE WHEN q.limit_overridden_at IS NOT NULL THEN q.concurrency_limit END, 'override', q.limit_override, 'overriddenAt', iso(q.limit_overridden_at),
    'overriddenBy', CASE WHEN q.limit_overridden_at IS NOT NULL THEN person_name(d.overridden_by) END) AS per_key_shown) p
$$;

-- What a button of the concurrency page does: to say when done, or the reason when it is refused.
CREATE FUNCTION manage_queue(environment text, person text, asked jsonb) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  e environments;
  q queues;
  is_limit boolean := asked ->> 'noun' = 'limit';
  action text := asked ->> 'action';
  mode text := asked ->> 'mode';
  per_key text := NULLIF(trim(asked ->> CASE WHEN mode = 'bounds' THEN 'perKeyLimit' ELSE 'concurrencyLimit' END), '');
  total text := CASE WHEN mode = 'bounds' THEN NULLIF(trim(asked ->> 'totalLimit'), '') END;
  percent text := CASE WHEN mode = 'percent' THEN NULLIF(trim(asked ->> 'percent'), '') END;
  refused text;
BEGIN
  SELECT * INTO e FROM environments WHERE id = environment;
  IF e.archived_at IS NOT NULL THEN RETURN json_build_object('problem', 'This branch is archived'); END IF;
  IF action IN ('environment-pause', 'environment-resume') THEN
    UPDATE environments SET paused = action = 'environment-pause' WHERE id = environment;
    RETURN json_build_object('done', CASE action WHEN 'environment-pause' THEN 'Environment paused' ELSE 'Environment resumed' END);
  END IF;
  IF asked ->> 'friendlyId' IS NULL THEN RETURN json_build_object('problem', 'Queue ID is required'); END IF;
  SELECT * INTO q FROM queues WHERE id = asked ->> 'friendlyId' AND environment_id = environment FOR NO KEY UPDATE;
  IF q.id IS NULL THEN RETURN json_build_object('problem', 'Queue not found'); END IF;
  CASE action
  WHEN 'queue-pause', 'queue-resume' THEN
    UPDATE queues SET paused = action = 'queue-pause' WHERE id = q.id;
    RETURN json_build_object('done', format('%s %s', CASE WHEN is_limit THEN 'Limit' ELSE 'Queue' END, CASE action WHEN 'queue-pause' THEN 'paused' ELSE 'resumed' END));
  WHEN 'queue-archive', 'queue-unarchive' THEN
    refused := CASE WHEN action = 'queue-archive' THEN archive_problem(environment, q.id) ->> 'reason' END;
    IF refused IS NOT NULL THEN RETURN json_build_object('problem', refused); END IF;
    INSERT INTO dashboard_queues AS d (queue_id, archived_at) VALUES (q.id, CASE action WHEN 'queue-archive' THEN now() END) ON CONFLICT (queue_id) DO UPDATE SET archived_at = excluded.archived_at;
    RETURN json_build_object('done', CASE action WHEN 'queue-archive' THEN 'Queue archived' ELSE 'Queue unarchived' END);
  WHEN 'queue-remove-override' THEN
    IF q.limit_overridden_at IS NULL AND q.total_overridden_at IS NULL THEN RETURN json_build_object('problem', 'Queue is not overridden'); END IF;
    UPDATE queues SET limit_override = NULL, limit_override_percent = NULL, limit_overridden_at = NULL, total_override = NULL, total_overridden_at = NULL WHERE id = q.id;
    RETURN json_build_object('done', CASE WHEN is_limit THEN 'Limit override removed' ELSE 'Queue concurrency limit reset' END);
  WHEN 'queue-override' THEN
    refused := CASE WHEN mode = 'bounds' THEN CASE
        WHEN per_key IS NULL AND total IS NULL THEN 'Enter a per-key limit, a total limit, or both'
        WHEN per_key !~ '^\d{1,9}$' OR per_key::integer > e.max_concurrency THEN format('Per-key limit must be a whole number between 0 and the environment limit of %s', e.max_concurrency)
        WHEN total !~ '^\d{1,9}$' OR total::integer NOT BETWEEN 1 AND e.max_concurrency THEN format('Total limit must be a whole number between 1 and the environment limit of %s', e.max_concurrency) END
      WHEN mode = 'percent' THEN CASE WHEN percent IS NULL THEN 'Percentage is required'
        WHEN percent !~ '^\d{1,3}(\.\d{1,6})?$' OR percent::numeric NOT BETWEEN 0.000001 AND 100 THEN 'Percentage must be greater than 0 and less than or equal to 100' END
      WHEN per_key IS NULL THEN 'Concurrency limit is required'
      WHEN per_key !~ '^\d{1,9}$' THEN 'Concurrency limit must be a valid number'
      WHEN per_key::integer > e.max_concurrency THEN format('Concurrency limit (%s) cannot exceed the environment limit (%s)', per_key, e.max_concurrency) END;
    IF refused IS NOT NULL THEN RETURN json_build_object('problem', refused); END IF;
    UPDATE queues SET limit_override = COALESCE(per_key::integer, GREATEST(1, floor(e.max_concurrency * percent::numeric / 100)), CASE WHEN mode = 'bounds' THEN limit_override END),
      limit_override_percent = percent::numeric, limit_overridden_at = CASE WHEN per_key IS NULL AND percent IS NULL THEN limit_overridden_at ELSE now() END,
      total_override = COALESCE(total::integer, total_override), total_overridden_at = CASE WHEN total IS NULL THEN total_overridden_at ELSE now() END WHERE id = q.id;
    INSERT INTO dashboard_queues AS d (queue_id, overridden_by) VALUES (q.id, person) ON CONFLICT (queue_id) DO UPDATE SET overridden_by = excluded.overridden_by;
    RETURN json_build_object('done', CASE WHEN mode = 'bounds' THEN CASE WHEN per_key IS NULL THEN 'Total limit overridden' WHEN total IS NULL THEN 'Per-key limit overridden' ELSE 'Per-key and total limits overridden' END
      WHEN is_limit THEN 'Limit overridden' ELSE 'Queue concurrency limit overridden' END);
  ELSE RETURN json_build_object('problem', 'Something went wrong');
  END CASE;
END
$$;

-- A batch as its page shows it. An item that could not start a run says why.
CREATE FUNCTION batch_shown(b batches, person text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', substr(b.id, 7), 'friendlyId', b.id, 'status', b.status, 'runCount', b.run_count, 'batchVersion', 'runengine:v2', 'isV2', true, 'createdAt', iso(b.created_at), 'updatedAt', iso(b.updated_at),
    'completedAt', NULL, 'processingStartedAt', iso(b.created_at), 'processingCompletedAt', iso(b.sealed_at), 'finishedAt', CASE WHEN b.status NOT IN ('PENDING', 'PROCESSING') THEN iso(b.updated_at) END, 'hasFinished', b.status NOT IN ('PENDING', 'PROCESSING'),
    'successfulRunCount', i.started - i.failed, 'failedRunCount', i.failed, 'idempotencyKey', b.idempotency_key, 'environment', CAST(environment_choice(e, person) AS jsonb) - 'branchName', 'errors', i.errors)
  FROM environments e, LATERAL (
    SELECT count(t.run_id) AS started, count(*) FILTER (WHERE f.error IS NOT NULL) AS failed,
      COALESCE(json_agg(json_build_object('id', r.id, 'index', t.index, 'taskIdentifier', r.task, 'error', f.error, 'errorCode', r.error ->> 'code', 'createdAt', iso(r.created_at)) ORDER BY t.index) FILTER (WHERE f.error IS NOT NULL), '[]') AS errors
    FROM batch_items t LEFT JOIN runs r ON r.id = t.run_id CROSS JOIN LATERAL (SELECT CASE WHEN r.batch_id = b.id AND r.error ->> 'type' = 'INTERNAL_ERROR' AND r.started_at IS NULL AND r.status = 'SYSTEM_FAILURE' THEN r.error ->> 'message' END AS error) f
    WHERE t.batch_id = b.id) i WHERE e.id = b.environment_id
$$;
