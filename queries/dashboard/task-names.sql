-- The tasks of the version that runs now.
SELECT COALESCE(json_agg(json_build_object('slug', t.task, 'triggerSource', trigger_source(t.trigger_source)) ORDER BY t.task), '[]') AS tasks FROM worker_tasks t WHERE t.worker_id = current_worker(:environmentId)
