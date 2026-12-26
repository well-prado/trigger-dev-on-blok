-- The runs that wait for an event at an address, those whose time is over first. No row when there is no such address.
SELECT COALESCE((SELECT json_agg(present_members(json_build_object('id', w.id, 'expiresAt', iso(w.expires_at), 'match', match_shown(w.match), 'filter', filter_shown(w.filter))) ORDER BY w.expires_at, w.id)
    FROM (SELECT * FROM webhook_waiters x WHERE x.endpoint_id = e.id AND x.ended_at IS NULL AND x.expires_at > now() ORDER BY x.expires_at, x.id OFFSET p.skipped LIMIT p.size) w), '[]') AS waiters,
  c.total, CASE WHEN c.total > p.skipped + p.size THEN CAST(p.skipped + p.size AS text) END AS "nextCursor"
FROM find_webhook(:environmentId, :named) e CROSS JOIN LATERAL (SELECT CAST(count(*) AS integer) AS total FROM webhook_waiters x WHERE x.endpoint_id = e.id AND x.ended_at IS NULL AND x.expires_at > now()) c
CROSS JOIN (SELECT CASE WHEN :cursor ~ '^\d{1,6}$' THEN CAST(:cursor AS integer) ELSE 0 END AS skipped, LEAST(CAST(:limit AS integer), 50) AS size) p
WHERE e.id IS NOT NULL
