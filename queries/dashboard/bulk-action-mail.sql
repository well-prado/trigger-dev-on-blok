-- What the e-mail at the end of an action over many runs says, and to whom.
SELECT u.email AS "to", b.id, environment_path(b.environment_id) || '/bulk-actions/' || b.id AS path, to_char(b.created_at AT TIME ZONE 'UTC', 'DD Mon YYYY, HH24:MI:SS') AS started, to_char(b.completed_at AT TIME ZONE 'UTC', 'DD Mon YYYY, HH24:MI:SS') AS completed,
  b.total, b.succeeded, b.failed, CASE b.type WHEN 'CANCEL' THEN 'canceled' ELSE 'replayed' END AS done, lower(b.type) AS action
FROM bulk_actions b JOIN blok_auth_users u ON u.id = b.person_id WHERE b.id = :id
