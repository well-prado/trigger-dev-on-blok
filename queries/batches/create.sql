-- Makes a batch, or gives back the one its idempotency key already made.
WITH made AS (
  INSERT INTO batches AS b (id, environment_id, run_count, open_count, idempotency_key, idempotency_scope, parent_run_id, resume_parent, traceparent, as_link, source)
  VALUES (:id, :environmentId, CAST(:runCount AS integer), CAST(:runCount AS integer), CAST(:idempotencyKey AS text),
    CAST(:idempotencyKey AS text) || ' ' || (SELECT COALESCE(string_agg(DISTINCT task, ' '), '') FROM jsonb_array_elements_text(COALESCE(NULLIF(CAST(:tasks AS jsonb) -> 'list', 'null'), '[]')) AS t (task)),
    CAST(:parentRunId AS text), COALESCE(CAST(:resumeParent AS boolean), false),
    sent_from(CAST(:traceparent AS text), CAST(:fromWorker AS text)), COALESCE(CAST(:asLink AS text) = '1', false),
    CASE WHEN CAST(:fromWorker AS text) <> '' THEN 'sdk' WHEN CAST(:clientSource AS text) IN ('sdk', 'cli', 'mcp') THEN :clientSource ELSE 'api' END)
  -- Writing the row it found makes the insert return it.
  ON CONFLICT (environment_id, idempotency_scope) DO UPDATE SET run_count = b.run_count
  RETURNING id, run_count, idempotency_key
)
SELECT id, CAST(json_strip_nulls(json_build_object('id', id, 'runCount', run_count, 'isCached', id <> :id,
    'idempotencyKey', CASE WHEN id = :id THEN idempotency_key END)) AS text) AS answer,
  CAST(json_build_object('sub', CAST(:environmentId AS text), 'pub', true) AS text) AS claims
FROM made
