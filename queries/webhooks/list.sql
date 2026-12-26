-- The addresses of an environment. `asked` is the query of the request, whose names have brackets.
SELECT json_build_object('data', COALESCE(json_agg(webhook_shown(e, :origin) ORDER BY e.declared_id, e.created_at DESC), '[]')) AS page
FROM (SELECT NULLIF(CAST(:asked AS jsonb) ->> 'filter[webhook]', '') AS named) a
JOIN webhook_endpoints e ON e.environment_id = :environmentId AND (a.named IS NULL OR e.declared_id = ANY (string_to_array(a.named, ',')))
