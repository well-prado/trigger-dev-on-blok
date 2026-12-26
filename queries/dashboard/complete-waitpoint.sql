-- Ends a wait from the dashboard: with an answer, as timed out, or as if its time had come. One that ended before keeps its end.
WITH found AS (
  SELECT id, type, COALESCE(:payload, '') = '' OR is_json(:payload) AS valid FROM waitpoints WHERE id = :id AND environment_id = :environmentId AND type IN ('MANUAL', 'DATETIME')
), done AS (
  UPDATE waitpoints w SET completed_at = now(), output_type = CASE WHEN f.type = 'MANUAL' THEN 'application/json' ELSE w.output_type END, output_is_error = f.type = 'MANUAL' AND COALESCE(:isTimeout, '') <> '',
    output = CASE WHEN f.type = 'MANUAL' THEN CASE WHEN COALESCE(:isTimeout, '') <> '' THEN CAST(json_build_object('code', 'TRIGGER_WAITPOINT_TIMEOUT', 'message', 'Waitpoint timed out at ' || iso(now())) AS text) ELSE COALESCE(NULLIF(:payload, ''), '{}') END END
  FROM found f WHERE w.id = f.id AND f.valid AND w.completed_at IS NULL
)
SELECT id, valid, CASE WHEN type = 'DATETIME' THEN 'Waitpoint skipped' WHEN COALESCE(:isTimeout, '') <> '' THEN 'Waitpoint timed out' ELSE 'Waitpoint completed' END AS said FROM found
