-- Whether a change of variables is in order, and the values a copy takes.
SELECT a.asked ->> 'problem' AS problem, COALESCE(a.asked -> 'variables', '[]') AS variables FROM environments e CROSS JOIN LATERAL asked_variable_change(e.project_id, CAST(:asked AS jsonb), :userId) a (asked) WHERE e.id = :environmentId
