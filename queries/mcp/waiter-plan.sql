-- What ending a wait for an event does, in the words its person approves, or why it cannot be done. Always one row.
SELECT CASE WHEN e.id IS NULL THEN 'Webhook endpoint not found. Use list_webhook_endpoints to see the endpoints in this environment'
    WHEN w.id IS NULL OR w.ended_at IS NOT NULL OR w.delivery_id IS NOT NULL OR w.expires_at < now() THEN 'The waiter is no longer waiting on this endpoint: a delivery matched it, it timed out or it was cancelled earlier' END AS problem,
  concat_ws(E'\n', format('Cancel webhook waiter %s on endpoint %s (%s).', w.id, to_json(e.declared_id), e.id),
    'It waits for: ' || (SELECT string_agg(m.key || ' = ' || CASE WHEN m.key ~* 'header' THEN '[hidden]' ELSE CAST(m.value AS text) END, ', ' ORDER BY m.key) FROM json_each(w.match) m) || '.',
    CASE WHEN w.filter IS NOT NULL THEN 'It has a filter as well.' END,
    'It is removed, so no delivery can match it any more, and every run waiting on it goes on with a WebhookWaiterCancelledError. The runs are not cancelled; what they do next is up to the task code.',
    'No event is delivered to the task, and it cannot be undone.') AS note
FROM (VALUES (1)) one (n) LEFT JOIN LATERAL (SELECT (find_webhook(:environmentId, :endpoint)).*) e ON true LEFT JOIN webhook_waiters w ON w.id = :waiterId AND w.endpoint_id = e.id
