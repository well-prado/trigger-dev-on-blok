-- The file that holds the payload or the output of a run; no row when it is not in one.
SELECT p.key, p.problem FROM runs r CROSS JOIN LATERAL find_packet(r.environment_id, CASE :field WHEN 'payload' THEN r.payload ELSE r.output END) p
WHERE r.id = :runId AND r.environment_id = :environmentId AND CASE :field WHEN 'payload' THEN r.payload_type WHEN 'output' THEN r.output_type END = 'application/store'
