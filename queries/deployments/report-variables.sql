-- Keeps which of the variables a build synced it may not read.
SELECT report_skipped_variables(:environmentId, :id, ARRAY(SELECT jsonb_path_query(a.said, '$.synced[*]') #>> '{}'), ARRAY(SELECT jsonb_path_query(a.said, '$.above[*]') #>> '{}')) AS "isKept"
FROM (SELECT CAST(:said AS jsonb) AS said) a
