-- One page of the logs of an environment. An agent says a time as ISO 8601, the page takes milliseconds.
SELECT p.page -> 'logs' AS logs, p.page -> 'pagination' AS pagination, p.page -> 'searchProgress' AS progress, p.page ->> 'error' AS error FROM (
  SELECT logs_page(:environmentId, a.asked || jsonb_strip_nulls(jsonb_build_object('from', milliseconds(read_date(a.asked ->> 'from')), 'to', milliseconds(read_date(a.asked ->> 'to'))))) AS page
  FROM (SELECT CAST(:asked AS jsonb) AS asked) a) p
