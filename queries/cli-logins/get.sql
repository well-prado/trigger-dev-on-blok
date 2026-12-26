-- A CLI login still in its 10 minutes.
SELECT approved_by IS NOT NULL AS approved,
  CAST(floor(extract(epoch FROM now() - created_at) / 60) AS integer) AS "startedMinutesAgo"
FROM cli_logins
WHERE code_hash = :codeHash AND created_at > now() - interval '10 minutes'
