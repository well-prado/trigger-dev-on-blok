-- One page of the actions over many runs of an environment, newest first, and who has made any.
WITH q AS (
  SELECT GREATEST(1, COALESCE(CAST(substring(asked ->> 'page' FROM '^\d{1,6}$') AS integer), 1)) AS page, asked_list(asked, 'types') AS types, asked_list(asked, 'statuses') AS statuses, asked_list(asked, 'users') AS users
  FROM (SELECT CAST(:asked AS jsonb) AS asked) a
), found AS (
  SELECT b FROM q JOIN bulk_actions b ON b.environment_id = :environmentId AND (q.types IS NULL OR b.type = ANY (q.types)) AND (q.statuses IS NULL OR b.status = ANY (q.statuses)) AND (q.users IS NULL OR b.person_id = ANY (q.users))
), counted AS (
  SELECT count(*) AS total FROM found
)
SELECT json_build_object('bulkActions', COALESCE((SELECT json_agg(json_build_object('friendlyId', (b).id, 'name', (b).name, 'status', (b).status, 'type', (b).type, 'createdAt', iso((b).created_at), 'completedAt', iso((b).completed_at),
    'totalCount', (b).total, 'user', bulk_action_person((b).person_id)) ORDER BY (b).created_at DESC, (b).id DESC) FROM (SELECT b FROM found ORDER BY (b).created_at DESC, (b).id DESC LIMIT 25 OFFSET (q.page - 1) * 25) shown), '[]'),
  'users', COALESCE((SELECT json_agg(json_build_object('id', u.id, 'name', person_name(u.id), 'email', u.email) ORDER BY u.id) FROM blok_auth_users u WHERE u.id IN (SELECT person_id FROM bulk_actions WHERE environment_id = :environmentId)), '[]'),
  'hasFilters', COALESCE(q.types, q.statuses, q.users) IS NOT NULL, 'currentPage', q.page, 'totalPages', CAST(ceil(counted.total / 25.0) AS integer), 'totalCount', counted.total, 'canAbort', true) AS page
FROM q, counted
