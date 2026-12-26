-- Replaces, ends, adds or deletes a token of a group. Always one row, as in change.sql.
SELECT a.answer, CAST(a.answer ->> 'status' AS integer) AS status,
  (SELECT json_agg(k) FROM (VALUES ('outcome'), ('error'), ('tokenId'), ('previousTokenValidUntil'), ('NOTHING'),
    (CASE WHEN CAST(:action AS text) IN ('rotate', 'mint-child') AND a.answer ->> 'error' IS NULL THEN 'NOTHING' ELSE 'token' END)) v (k) WHERE a.answer ->> k IS NULL) AS absent
FROM (SELECT change_group_tokens(:groupId, :action, CAST(:graceSeconds AS double precision), :tokenId, :tokenHash) AS answer OFFSET 0) a
