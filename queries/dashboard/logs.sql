-- One page of the logs of an environment, with the filters of the address.
SELECT p.page, p.page ->> 'error' AS error FROM (SELECT logs_page(:environmentId, CAST(:asked AS jsonb)) AS page) p
