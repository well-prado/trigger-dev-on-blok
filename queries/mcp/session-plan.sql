-- What a change to a session does, in the words its person approves, or why it cannot be done. `asked` has only what the agent said. Always one row.
WITH asked AS (SELECT CAST(:action AS text) AS action, CAST(:asked AS jsonb) AS said), s AS (SELECT (find_session(:environmentId, :session)).*),
changes AS (
  SELECT string_agg(format('%s: %s → %s', name, before, after), E'\n' ORDER BY place) AS lines FROM s CROSS JOIN asked CROSS JOIN LATERAL (VALUES
    (1, 'Tags', jsonb_exists(said, 'tags'), to_jsonb(s.tags), said -> 'tags'),
    (2, 'Metadata, replaced in full', jsonb_exists(said, 'metadata'), COALESCE(CAST(s.metadata AS jsonb), 'null'), said -> 'metadata')) c (place, name, is_said, before, after)
  WHERE is_said AND before IS DISTINCT FROM after
)
SELECT CASE
    WHEN s.id IS NULL THEN 'Session not found. Use list_sessions to see the sessions in this environment'
    WHEN a.action = 'update' AND a.said = '{}' THEN 'Pass tags, metadata or both'
    WHEN a.action = 'update' AND jsonb_exists(a.said -> 'metadata', 'mcpBinding') THEN 'metadata.mcpBinding is reserved for MCP agent chats and can''t be set'
    WHEN a.action = 'update' AND changes.lines IS NULL THEN format('Session %s already has these tags and metadata', s.id)
    WHEN a.action = 'close' AND s.closed_at IS NOT NULL THEN format('Session %s is already closed', s.id)
    WHEN a.action = 'write' AND s.closed_at IS NOT NULL THEN 'This session is closed. Use list_sessions to find an open one'
    WHEN a.action = 'write' AND s.expires_at < now() THEN 'This session has expired. Use list_sessions to find an open one' END AS problem,
  concat_ws(E'\n', format(CASE a.action WHEN 'update' THEN 'Update session %s of agent %s:' WHEN 'close' THEN 'Close session %s of agent %s for good. A closed session can''t be reopened: it accepts no more input and starts no more runs.'
      ELSE 'Append one record to a channel of session %s of agent %s. It wakes no run and starts none.' END, s.id, to_json(s.task)),
    CASE a.action WHEN 'update' THEN concat_ws(E'\n', changes.lines, CASE WHEN s.closed_at IS NOT NULL THEN 'It is closed, and stays closed.' END, 'Its external ID, status and runs do not change.')
      WHEN 'close' THEN CASE WHEN s.current_run_id IS NULL THEN 'It has no current run, so no run is told.' ELSE 'A close message is sent on its input; a run waiting on it stops when it handles the message.' END END) AS note,
  s.id
FROM asked a LEFT JOIN s ON true LEFT JOIN changes ON true
