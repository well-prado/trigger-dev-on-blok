-- Makes a schedule, or changes the one its id or key names. `schedules` is a list of one, or null with the `problem`.
SELECT saved ->> 'problem' AS problem, CASE WHEN saved -> 'schedule' IS NOT NULL THEN CAST(json_build_array(saved -> 'schedule') AS text) END AS schedules
FROM save_schedule(:environmentId, CAST(:wanted AS text), CAST(:key AS text), COALESCE(CAST(:createOnly AS boolean), false), COALESCE(CAST(:active AS boolean), true), CAST(:options AS jsonb)) AS saved
