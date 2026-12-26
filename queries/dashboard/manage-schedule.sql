-- Turns a schedule on or off, or deletes it.
SELECT done ->> 'problem' AS problem, task_path(:environmentId, done ->> 'task') AS path FROM manage_schedule(:environmentId, :id, :action) done
