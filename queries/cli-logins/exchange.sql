-- Trades an approved CLI login for a personal access token, once. The CLI proves it started the login
-- (code verifier) and that the person who approved it is at its terminal (approval code).
WITH spent AS (
  DELETE FROM cli_logins
  WHERE code_hash = :codeHash AND created_at > now() - interval '10 minutes'
    AND approval_hash = encode(sha256(convert_to(regexp_replace(upper(:approvalCode), '[^0-9A-Z]', '', 'g'), 'UTF8')), 'hex')
    AND code_challenge = translate(encode(sha256(convert_to(:codeVerifier, 'UTF8')), 'base64'), '+/=', '-_')
  RETURNING approved_by
), made AS (
  INSERT INTO personal_tokens (id, user_id, name, token_hash, token_hint, idle_timeout_seconds)
  SELECT :id, approved_by, 'cli', :tokenHash, :tokenHint, 90 * 86400 FROM spent
  RETURNING token_hint
)
SELECT COALESCE(
  CAST((SELECT json_build_object('token', CAST(:token AS text), 'obfuscatedToken', token_hint) FROM made) AS text), 'null'
) AS token
