-- An alert that could not be sent waits a little longer each time, and is given up after the third (the eighth when it tells what a monitoring alert found), or at once when sending it again
-- would say the same. One refused only because too many are sent waits without counting, for an hour at most.
UPDATE alerts a SET tries = a.tries + CASE WHEN next.waits = 'busy' THEN 0 ELSE 1 END, problem = :problem, state = CASE next.waits WHEN 'no' THEN 'failed' ELSE 'pending' END,
  due_at = CASE next.waits WHEN 'busy' THEN now() + interval '30 seconds' WHEN 'yes' THEN now() + power(2, a.tries) * interval '1 second' END, ended_at = CASE next.waits WHEN 'no' THEN now() END
FROM (SELECT id, CASE WHEN :code IN ('http_busy', 'ratelimited') AND created_at > now() - interval '1 hour' THEN 'busy'
  WHEN tries < CASE type WHEN 'alert_raised' THEN 7 ELSE 2 END AND :code NOT IN ('account_inactive', 'invalid_blocks', 'unconnected') THEN 'yes' ELSE 'no' END AS waits FROM alerts WHERE id = :id AND state = 'pending') next
WHERE a.id = next.id
