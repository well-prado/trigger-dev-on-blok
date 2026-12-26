-- The address a confirmation link is for.
SELECT json_build_object('token', CASE WHEN p.email IS NULL THEN '' ELSE :token END, 'email', p.email) AS page
FROM (SELECT (SELECT pending_email FROM dashboard_people WHERE pending_hash = encode(sha256(convert_to(COALESCE(:token, ''), 'UTF8')), 'hex') AND pending_until > now()) AS email) p
