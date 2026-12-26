-- The page of session upgrades: from which version on sessions move to the current one, who said so, and what an agent's code says.

ALTER TABLE skew_thresholds ADD COLUMN set_by_person text;
ALTER TABLE skew_threshold_changes ADD COLUMN person text, ADD COLUMN key_name text;

-- Notes who made the changes of this transaction: a person, or a key by its name or its last four characters. Never the key.
CREATE FUNCTION sign_threshold_changes(environment text, by_person text, credential text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  token text := regexp_replace(credential, '^\s*Bearer\s+', '', 'i');
  named text := CASE WHEN token LIKE 'tr\_pat\_%' OR token LIKE 'tr\_uat\_%' THEN NULL
    WHEN token ~ '^tr_[a-z]+_sk_' THEN COALESCE((SELECT k.name FROM environment_keys k WHERE k.key_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex')), 'API key ...' || right(token, 4))
    ELSE 'Secret key ...' || right(token, 4) END;
BEGIN
  -- An API's call has a person only when the token is one's own.
  UPDATE skew_threshold_changes SET person = CASE WHEN named IS NULL THEN by_person END, key_name = named WHERE environment_id = environment AND created_at = now();
  UPDATE skew_thresholds SET set_by_person = CASE WHEN set_by = 'user' THEN by_person END WHERE environment_id = environment AND set_at = now();
END $$;

-- A threshold as the page and the dialog show it.
CREATE FUNCTION shown_threshold(t skew_thresholds, viewer text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN t.version IS NOT NULL THEN json_build_object('version', t.version, 'setAt', iso(t.set_at), 'scope', CASE t.task WHEN '' THEN 'environment' ELSE 'task' END,
    'setBy', json_build_object('type', t.set_by, 'name', (SELECT d.name FROM dashboard_people d WHERE d.user_id = t.set_by_person)), 'byYou', t.set_by = 'user' AND t.set_by_person IS NOT DISTINCT FROM viewer) END
$$;

-- What an agent's code says of moving its sessions. An SDK that hands turns over says `versionSkew` too, but for an agent that is written by hand.
CREATE FUNCTION agent_in_code(agent jsonb) RETURNS json LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN agent ->> 'versionSkew' IS NOT NULL THEN json_build_object('type', 'versionSkew', 'versionSkew', agent -> 'versionSkew')
    WHEN agent -> 'turnHandover' = 'true' THEN '{"type": "custom"}' ELSE '{"type": "not-reported"}' END
$$;

CREATE FUNCTION session_upgrades_page(environment text, viewer text) RETURNS json LANGUAGE sql STABLE AS $$
  WITH whole AS (SELECT * FROM skew_thresholds WHERE environment_id = environment AND task = ''),
  agents AS (
    SELECT t.task, agent_in_code(t.agent) AS code FROM environments e JOIN worker_tasks t ON t.worker_id = e.current_worker_id WHERE e.id = environment AND t.trigger_source = 'AGENT'
  ), listed AS (
    -- With what else has a threshold of its own, so that it can be cleared.
    SELECT task, code FROM agents
    UNION ALL SELECT o.task, '{"type": "not-in-current"}' FROM skew_thresholds o WHERE o.environment_id = environment AND o.task <> '' AND o.task NOT IN (SELECT a.task FROM agents a)
  )
  SELECT json_build_object('environmentId', environment, 'canWriteDeployments', true, 'midTurnHandover', true,
    'currentVersion', (SELECT d.version FROM environments e JOIN deployments d ON d.worker_id = e.current_worker_id WHERE e.id = environment),
    'threshold', (SELECT shown_threshold(CAST(whole AS skew_thresholds), viewer) FROM whole),
    -- The higher of an agent's own and the environment's counts.
    'agents', (SELECT COALESCE(json_agg(json_build_object('task', l.task, 'inCode', l.code, 'threshold', shown_threshold(CASE WHEN h.own THEN o ELSE w END, viewer), 'lowerOwnVersion', CASE WHEN NOT h.own THEN o.version END) ORDER BY l.task COLLATE "C"), '[]')
      FROM listed l LEFT JOIN skew_thresholds o ON o.environment_id = environment AND o.task = l.task LEFT JOIN skew_thresholds w ON w.environment_id = environment AND w.task = ''
      CROSS JOIN LATERAL (SELECT o.version IS NOT NULL AND (w.version IS NULL OR version_order(o.version) >= version_order(w.version)) AS own) h),
    'changes', (SELECT COALESCE(json_agg(json_build_object('id', CAST(c.id AS text), 'task', NULLIF(c.task, ''), 'kind', c.kind, 'version', c.version, 'currentVersion', c.current_version,
        'source', CASE WHEN c.kind = 'cleared-by-rollback' THEN 'rollback' WHEN c.person IS NOT NULL THEN 'dashboard' ELSE 'api' END,
        'actorName', CASE WHEN c.person IS NOT NULL THEN COALESCE((SELECT d.name FROM dashboard_people d WHERE d.user_id = c.person), 'a team member') ELSE c.key_name END, 'createdAt', iso(c.created_at)) ORDER BY c.id DESC), '[]')
      FROM (SELECT * FROM skew_threshold_changes WHERE environment_id = environment ORDER BY id DESC LIMIT 20) c))
$$;

-- What the dialog that sets a threshold offers, for one task or, without one, for the whole environment.
CREATE FUNCTION threshold_choices(environment text, of_task text, viewer text) RETURNS json LANGUAGE sql STABLE AS $$
  WITH here AS (SELECT d.* FROM environments e JOIN deployments d ON d.worker_id = e.current_worker_id WHERE e.id = environment),
  agent AS (SELECT agent_in_code(t.agent) AS code FROM here JOIN worker_tasks t ON t.worker_id = here.worker_id WHERE t.task = of_task AND t.trigger_source = 'AGENT'),
  recent AS (SELECT d.version, d.worker_id FROM here, deployments d WHERE d.environment_id = environment AND d.status = 'DEPLOYED' AND d.created_at <= here.created_at ORDER BY d.created_at DESC LIMIT 100),
  offered AS (
    SELECT r.version FROM recent r, here WHERE version_order(r.version) <= version_order(here.version)
      AND (of_task IS NULL OR EXISTS (SELECT 1 FROM worker_tasks t WHERE t.worker_id = r.worker_id AND t.task = of_task)) ORDER BY version_order(r.version) DESC LIMIT 50
  )
  SELECT CAST(jsonb_build_object('currentVersion', (SELECT version FROM here), 'midTurnHandover', true,
    'versions', COALESCE((SELECT jsonb_agg(version ORDER BY version_order(version) DESC) FROM offered), '[]'),
    'threshold', (SELECT shown_threshold(t, viewer) FROM skew_thresholds t WHERE t.environment_id = environment AND t.task IN ('', COALESCE(of_task, '')) ORDER BY t.task DESC LIMIT 1))
    -- Said only of an agent; null when its SDK does not say.
    || COALESCE((SELECT jsonb_build_object('versionSkew', code -> 'versionSkew') FROM agent WHERE code ->> 'type' <> 'custom'), '{}') AS json)
$$;
