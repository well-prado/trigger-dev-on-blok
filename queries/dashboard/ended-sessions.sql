-- Forgets the sign-ins of a person that must end: all but this one, or, with `only`, this one alone.
DELETE FROM dashboard_sessions WHERE user_id = :userId AND (token_hash = encode(sha256(convert_to(COALESCE(:token, ''), 'UTF8')), 'hex')) = :only
RETURNING id, CAST(extract(epoch FROM expires_at) AS bigint) AS "expiresAt"
