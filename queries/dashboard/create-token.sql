-- Makes a personal access token.
INSERT INTO personal_tokens (id, user_id, name, token_hash, token_hint, expires_at)
VALUES (new_id('pat_'), :userId, btrim(:name), :hash, :hint, read_date(:expiresAt))
RETURNING id, name, token_hint AS "obfuscatedToken", iso(expires_at) AS "expiresAt"
