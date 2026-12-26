-- Renames a project, or puts it away.
SELECT r -> 'problem' AS problem, CASE WHEN r ->> 'said' IS NOT NULL THEN json_build_object('message', r ->> 'said', 'type', 'success') END AS toast, r ->> 'goesTo' AS "goesTo" FROM change_project(:environmentId, :userId, CAST(:said AS jsonb)) r
