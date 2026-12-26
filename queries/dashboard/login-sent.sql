-- Where the sign-in form leads, and what went wrong. `allowed` is empty when no link was asked for.
SELECT CASE WHEN sent THEN '/login/magic' ELSE '/login' END AS "goesTo", COALESCE(CASE WHEN sent THEN CAST(:send AS json) ->> 0 END, '') AS email, sent, CASE WHEN sent THEN CAST(:send AS json) ELSE '[]' END AS send,
  CASE WHEN sent OR :action = 'reset' THEN 'none' WHEN asked THEN 'many' WHEN NOT CAST(:permitted AS boolean) THEN 'refused' WHEN NOT CAST(:mail AS boolean) THEN 'mail' ELSE 'address' END AS error
FROM (SELECT json_array_length(CAST(:allowed AS json)) > 0 AS asked, COALESCE(CAST(CAST(:allowed AS json) -> 0 ->> 'allowed' AS boolean), false) AS sent) a
