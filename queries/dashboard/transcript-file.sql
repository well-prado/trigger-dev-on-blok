-- Whether a session has saved messages, and where to download them from unless that was all that was asked.
SELECT CAST(:total AS integer) > 0 AS available, CASE WHEN NOT asks THEN CAST(:url AS text) END AS url, CASE WHEN CAST(:total AS integer) = 0 AND NOT asks THEN 'No saved transcript is available.' END AS problem
FROM (SELECT COALESCE(CAST(:check AS text), '') = '1' AS asks) c
