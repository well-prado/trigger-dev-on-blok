-- The tokens an environment made for its runs to wait for, as the API shows them.
CREATE INDEX waitpoints_made ON waitpoints (environment_id, created_at DESC, id DESC) WHERE type = 'MANUAL' AND stream IS NULL;

-- Whether the scopes of a caller let it complete a token: its URL alone does that, so only those who may see it.
CREATE FUNCTION may_complete(scopes jsonb, token text) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT scopes ?| ARRAY['admin', 'write:all', '*:all', 'write:waitpoints', '*:waitpoints', 'write:waitpoints:' || token, '*:waitpoints:' || token]
$$;

CREATE FUNCTION token_status(w waitpoints) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN w.completed_at IS NULL THEN 'WAITING' WHEN w.output_is_error THEN 'TIMED_OUT' ELSE 'COMPLETED' END
$$;

CREATE FUNCTION token_listed(w waitpoints, origin text, scopes jsonb) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT present_members(json_build_object('id', w.id,
    'url', CASE WHEN may_complete(scopes, w.id) THEN origin || '/api/v1/waitpoints/tokens/' || w.id || '/callback/' || w.callback_key ELSE '' END,
    'status', token_status(w), 'completedAt', iso(w.completed_at), 'timeoutAt', iso(w.completes_at), 'completedAfter', iso(w.completes_at),
    'idempotencyKey', w.idempotency_key, 'idempotencyKeyExpiresAt', iso(w.idempotency_expires_at),
    'tags', ARRAY(SELECT t FROM unnest(w.tags) t ORDER BY t COLLATE "und-x-icu"), 'createdAt', iso(w.created_at)))
$$;

-- One token has more to say: what it was completed with, and a key even when its maker gave none.
CREATE FUNCTION token_shown(w waitpoints, origin text, scopes jsonb) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT joined_members(token_listed(w, origin, scopes), present_members(json_build_object('type', w.type, 'tags', w.tags,
    'idempotencyKey', COALESCE(w.idempotency_key, substr(w.id, 11)), 'userProvidedIdempotencyKey', w.idempotency_key IS NOT NULL,
    -- What says the number of a record before it is for the run only.
    'output', CASE WHEN w.output_type = 'application/vnd.trigger.session-record' THEN substr(w.output, strpos(w.output, E'\n') + 1) ELSE w.output END,
    'outputType', CASE WHEN w.output_type = 'application/vnd.trigger.session-record' THEN 'application/json' ELSE COALESCE(w.output_type, 'application/json') END, 'outputIsError', w.output_is_error)))
$$;
