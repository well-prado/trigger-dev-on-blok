-- A page of the error groups of an environment, or {"problem"} when the query string is not right.
SELECT page ->> 'problem' AS problem, CAST(page AS text) AS page FROM error_groups_page(:environmentId, CAST(:query AS json)) page
