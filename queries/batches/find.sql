-- A batch about to receive items.
SELECT run_count AS "runCount", status = 'ABORTED' AS aborted FROM batches WHERE id = :id AND environment_id = :environmentId
