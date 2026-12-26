-- A deployment by its ID or by the short code that people see.
SELECT id FROM deployments WHERE environment_id = :environmentId AND (id = :named OR short_code = :named) ORDER BY created_at DESC LIMIT 1
