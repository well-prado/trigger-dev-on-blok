-- Keeps a key the CLI works with for some minutes, and drops the ones that ended.
WITH ended AS (
  DELETE FROM session_keys WHERE environment_id = :environmentId AND expires_at <= now()
)
INSERT INTO session_keys (key_hash, environment_id, scopes, expires_at) VALUES (:keyHash, :environmentId, string_to_array(:scopes, ' '), now() + make_interval(mins => CAST(:minutes AS integer)))
RETURNING iso(expires_at) AS "expiresAt", (SELECT p.name FROM projects p JOIN environments e ON e.project_id = p.id WHERE e.id = :environmentId) AS name
