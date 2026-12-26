-- Saves the variables of the create dialog.
SELECT 1 AS done FROM environments e CROSS JOIN LATERAL add_variables(e.project_id, CAST(:places AS jsonb), CAST(:sealed AS jsonb), :secret, :secretOfNew, :userId) WHERE e.id = :environmentId
