-- Spends the link of a sign-in e-mail: it works once, for its 15 minutes. No address for one that does not work.
WITH spent AS (
  UPDATE blok_auth_magic_links SET used_at = CAST(extract(epoch FROM now()) AS bigint)
  WHERE token_hash = :hash AND used_at IS NULL AND expires_at > extract(epoch FROM now()) RETURNING email
)
SELECT (SELECT email FROM spent) AS email
