-- Ends a personal access token.
UPDATE personal_tokens SET revoked_at = now() WHERE id = :id AND user_id = :userId AND revoked_at IS NULL RETURNING id
