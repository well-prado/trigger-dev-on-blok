-- Makes a group, or the region of a project. Always one row: what was done or why not, and which members the answer goes without.
SELECT a.answer, CAST(a.answer ->> 'status' AS integer) AS status, a.answer ->> 'tokenId' AS "tokenId",
  (SELECT json_agg(k) FROM (VALUES ('outcome'), ('error'), ('workerGroup'), ('project'), ('NOTHING'), (CASE WHEN a.answer ->> 'tokenId' IS NULL THEN 'token' ELSE 'NOTHING' END)) v (k) WHERE a.answer ->> k IS NULL) AS absent
FROM (SELECT change_groups(CAST(:ask AS jsonb), :tokenHash) AS answer OFFSET 0) a
