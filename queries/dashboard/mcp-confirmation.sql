-- What an agent asked its person to approve, or nothing of it when the link was used, has expired or is another person's.
SELECT COALESCE((
  SELECT json_build_object('tool', c.tool, 'target', c.target, 'client', COALESCE(c.client, 'Personal access token'), 'preview', c.preview,
    'approved', c.approved_at IS NOT NULL, 'denied', c.denied_at IS NOT NULL, 'truncated', c.is_cut, 'csrf', '')
  FROM mcp_confirmations c WHERE c.id = :id AND c.user_id = :userId AND c.used_at IS NULL AND c.expires_at > now()
), '{}') AS page
