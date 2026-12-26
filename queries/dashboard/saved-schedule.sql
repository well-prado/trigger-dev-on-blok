-- What to say of a saved schedule. A form in a window says it itself and stays where it is.
SELECT m.message, CASE WHEN m.moves THEN json_build_object('message', m.message, 'type', 'success') END AS toast, CASE WHEN m.moves THEN environment_path(:environmentId) END AS path
FROM (SELECT CASE WHEN CAST(:changed AS text) IS NULL THEN 'Schedule created' ELSE 'Schedule updated' END AS message, CAST(:asJson AS text) IS DISTINCT FROM 'json' AS moves) m
