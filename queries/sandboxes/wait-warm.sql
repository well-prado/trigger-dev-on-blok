-- What a runner that is done does next: its new run, or nothing yet. A status that is no success sends it away.
SELECT n.taken, CASE WHEN n.taken IS NULL THEN 404 ELSE 200 END AS status FROM (SELECT wait_warm(:name, :environmentId, CAST(:look AS integer) = 1) AS taken) n
