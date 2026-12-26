-- What `trigger dev` asks before it starts to work.
SELECT e.id, p.external_ref AS "projectRef", e.max_concurrency AS "maxConcurrency" FROM environments e JOIN projects p ON p.id = e.project_id WHERE e.id = :environmentId
