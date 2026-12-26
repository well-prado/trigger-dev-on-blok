-- The tasks to test: those of the version that runs now.
SELECT json_build_object('tasks', test_tasks(:environmentId)) AS page
