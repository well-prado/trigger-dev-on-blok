-- Completes a token for a caller of its environment, with the `data` of what was sent, which may be nothing. One completed before keeps its first answer.
WITH found AS (
  SELECT id FROM waitpoints WHERE id = :id AND type = 'MANUAL' AND environment_id = :environmentId
), completed AS (
  UPDATE waitpoints w SET completed_at = now(), output = CAST(CAST(:output AS json) -> 'data' AS text), output_type = 'application/json'
  FROM found f WHERE w.id = f.id AND w.completed_at IS NULL
)
SELECT id FROM found
