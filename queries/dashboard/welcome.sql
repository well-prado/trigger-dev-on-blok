-- Keeps who a person said they are, the first time they come in.
WITH asked AS (
  SELECT CAST(:said AS jsonb) AS s
), checked AS (
  SELECT s, CASE WHEN length(btrim(COALESCE(s ->> 'name', ''))) NOT BETWEEN 3 AND 50 THEN json_build_object('message', 'Invalid name', 'fields', json_build_object('name', 'Your username must be between 3 and 50 characters long'))
    WHEN lower(s ->> 'email') IS DISTINCT FROM (SELECT lower(email) FROM blok_auth_users WHERE id = :userId) THEN json_build_object('message', 'Invalid email', 'fields', json_build_object('email', 'Sign in with the address you want to use, or change it later in your account')) END AS problem FROM asked
), kept AS (
  INSERT INTO dashboard_people (user_id, name, welcomed_at, referral_source, onboarding)
  SELECT :userId, btrim(s ->> 'name'), now(), CASE WHEN s ->> 'referralSource' = 'Other' AND s ->> 'referralSourceOther' <> '' THEN 'Other: ' || (s ->> 'referralSourceOther') ELSE NULLIF(s ->> 'referralSource', '') END,
    (SELECT COALESCE(jsonb_object_agg(key, value), '{}') FROM jsonb_each_text(s) WHERE key IN ('referralSource', 'referralSourcePosition', 'referralSourceOther', 'role', 'rolePosition', 'roleOther') AND value <> '') FROM checked WHERE problem IS NULL
  ON CONFLICT (user_id) DO UPDATE SET name = excluded.name, welcomed_at = excluded.welcomed_at, referral_source = excluded.referral_source, onboarding = excluded.onboarding, updated_at = now()
)
SELECT problem, CASE WHEN problem IS NULL THEN json_build_object('message', 'Your details have been updated.', 'type', 'success') END AS toast, CASE WHEN problem IS NULL THEN '/' END AS "goesTo" FROM checked
