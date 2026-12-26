-- Makes a branch, or finds the one there is.
SELECT c ->> 'problem' AS problem, CAST(c ->> 'existed' AS boolean) AS existed, c ->> 'name' AS name, c ->> 'path' || CASE :type WHEN 'DEVELOPMENT' THEN '/dev-branches' ELSE '/branches' END || '?dialogClosed=true' AS path
FROM create_branch(:projectId, :userId, :type, :name, NULL, :hash, :sealed) c
