-- Completes a token from its own URL, when the key of the URL is its own. One completed before keeps its first answer.
WITH found AS (
  SELECT id, callback_key = :callbackKey AS allowed FROM waitpoints WHERE id = :id AND type = 'MANUAL'
), completed AS (
  UPDATE waitpoints w SET completed_at = now(), output = CAST(:output AS text), output_type = 'application/json'
  FROM found f WHERE w.id = f.id AND f.allowed AND w.completed_at IS NULL
)
SELECT f.id IS NOT NULL AS known, COALESCE(f.allowed, false) AS allowed FROM (SELECT) one LEFT JOIN found f ON true
