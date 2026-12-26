-- A CLI login that waits for its approval, or an agent that asks to come in, and who would approve it.
WITH mine AS (
  SELECT o.* FROM organizations o JOIN organization_members m ON m.organization_id = o.id AND m.user_id = :userId WHERE o.deleted_at IS NULL
)
SELECT COALESCE(oauth_consent(:codeHash, :userId, CAST(:asked AS json) ->> 'state', :csrf), CASE WHEN l.code_hash IS NULL THEN json_build_object('status', 'invalid', 'source', s.source, 'clientName', s.client)
  ELSE json_build_object('status', 'consent', 'source', s.source, 'clientName', s.client, 'legacy', false, 'requesterIp', l.requester_ip, 'requesterLocation', NULL, 'requiresNetworkConfirmation', false,
    'startedMinutesAgo', CAST(floor(extract(epoch FROM now() - l.created_at) / 60) AS integer), 'account', json_build_object('email', u.email, 'name', d.name),
    'organizations', COALESCE((SELECT json_agg(json_build_object('id', x.id, 'title', x.title) ORDER BY x.title) FROM (SELECT o.id, o.title FROM mine o ORDER BY o.title LIMIT 10) x), '[]'),
    'hiddenOrganizationCount', greatest((SELECT count(*) FROM mine) - 10, 0)) END) AS page
FROM blok_auth_users u LEFT JOIN dashboard_people d ON d.user_id = u.id
CROSS JOIN LATERAL (SELECT COALESCE(CAST(:asked AS json) ->> 'source', 'cli') AS source, COALESCE(CAST(:asked AS json) ->> 'clientName', 'unknown') AS client) s
LEFT JOIN cli_logins l ON l.code_hash = :codeHash AND l.approved_by IS NULL AND l.created_at > now() - interval '10 minutes'
WHERE u.id = :userId
