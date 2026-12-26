-- Changes the address of a person to the one whose link was opened.
WITH link AS (
  SELECT d.user_id, d.pending_email AS new, u.email AS old, EXISTS (SELECT 1 FROM blok_auth_users x WHERE lower(x.email) = d.pending_email AND x.id <> u.id) AS taken
  FROM dashboard_people d JOIN blok_auth_users u ON u.id = d.user_id WHERE d.pending_hash = encode(sha256(convert_to(COALESCE(:token, ''), 'UTF8')), 'hex') AND d.pending_until > now()
), changed AS (
  UPDATE blok_auth_users u SET email = link.new FROM link WHERE u.id = link.user_id AND NOT link.taken RETURNING u.id
), spent AS (
  UPDATE dashboard_people d SET pending_email = NULL, pending_hash = NULL, pending_until = NULL, updated_at = now() FROM changed WHERE d.user_id = changed.id
)
SELECT CASE WHEN link.user_id IS NULL THEN 'This confirmation link is invalid or has expired.' WHEN link.taken THEN 'Email is already being used by a different account'
    WHEN link.user_id = :userId THEN 'Your email address has been updated.' ELSE format('Your email address is now %s. Use it to log in.', link.new) END AS message,
  CASE WHEN link.user_id IS NULL OR link.taken THEN 'error' ELSE 'success' END AS type, CASE WHEN CAST(:userId AS text) IS NULL THEN '/login' ELSE '/account' END AS "goesTo",
  CASE WHEN NOT link.taken THEN link.old END AS old, link.new, CASE WHEN NOT link.taken THEN link.user_id END AS "changedUserId"
FROM (VALUES (1)) one (n) LEFT JOIN link ON true
