-- The file that holds what a run was told by something it waited for, the last time it went on; no row when there is none.
SELECT p.key, p.problem FROM runs r CROSS JOIN LATERAL json_array_elements(execution_message(r) -> 'completedWaitpoints') w
CROSS JOIN LATERAL find_packet(r.environment_id, w ->> 'output') p
WHERE r.id = :runId AND r.environment_id = :environmentId AND w ->> 'friendlyId' = :waitpointId AND w ->> 'outputType' = 'application/store'
