-- The items of batch_trigger_tasks as the API's own batch takes them, where the task's field is `task`.
SELECT jsonb_agg((item - 'taskId') || jsonb_build_object('task', item ->> 'taskId') ORDER BY place) AS items
FROM jsonb_array_elements(CAST(:items AS jsonb)) WITH ORDINALITY AS asked (item, place)
