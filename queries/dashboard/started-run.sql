-- Where the page of a run just started is.
SELECT r.span_id AS "spanId", environment_path(r.environment_id) AS path FROM runs r WHERE r.id = :id
