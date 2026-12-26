-- Makes a change of variables and says what it did, as a toast, or why it did not.
SELECT c.done ->> 'problem' AS problem, CASE WHEN c.done ->> 'said' IS NOT NULL THEN json_build_object('message', c.done ->> 'said', 'type', 'success') END AS toast
FROM environments e CROSS JOIN LATERAL (SELECT CASE WHEN CAST(:asked AS jsonb) ? 'items' THEN ignore_variable_reasons(e.project_id, CAST(:asked AS jsonb), :userId)
  ELSE json_build_object('said', change_variables(e.project_id, CAST(:asked AS jsonb), CAST(:sealed AS jsonb), :userId)) END) c (done) WHERE e.id = :environmentId
