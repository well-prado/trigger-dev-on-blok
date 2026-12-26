-- Whether `trigger dev` is connected to an environment. It says it is there every few seconds.
SELECT CASE WHEN p.state IS DISTINCT FROM :seen THEN json_build_array(json_build_object('id', p.state, 'event', 'presence', 'data',
  CAST(json_build_object('isConnected', p.here, 'environmentId', p.id, 'timestamp', iso(now())) AS text))) ELSE '[]' END AS events
FROM (SELECT e.id, h.here, CASE WHEN h.here THEN 'here' ELSE 'gone' END AS state FROM environments e CROSS JOIN LATERAL (SELECT COALESCE(e.worker_seen_at > now() - interval '1 minute', false) AS here) h WHERE e.id = :environmentId) p
