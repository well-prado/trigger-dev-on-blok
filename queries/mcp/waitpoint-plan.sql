-- What ending a wait does, in the words its person approves, or why it cannot be done. Always one row.
WITH asked AS (SELECT CAST(:action AS text) AS action, CAST(:output AS text) AS output),
w AS (SELECT * FROM waitpoints WHERE id = :id AND environment_id = :environmentId),
waiting AS (SELECT count(*) AS total, string_agg(run_id, ', ' ORDER BY run_id) FILTER (WHERE place <= 5) AS shown, left(md5(string_agg(run_id, ' ' ORDER BY run_id)), 12) AS mark
  FROM (SELECT run_id, row_number() OVER (ORDER BY run_id) AS place FROM (SELECT DISTINCT run_id FROM run_waits WHERE waitpoint_id = :id AND resumed_in IS NULL) d) r)
SELECT CASE
    WHEN w.id IS NULL THEN 'Waitpoint not found. Use list_waitpoint_tokens to see the tokens in this environment'
    WHEN w.type NOT IN ('MANUAL', 'DATETIME') THEN format('Waitpoint %s waits for a %s to finish and cannot be completed by hand', w.id, lower(w.type))
    WHEN w.type = 'MANUAL' AND a.action = 'skip' THEN format('Waitpoint %s is a token; use action complete or timeout', w.id)
    WHEN w.type = 'DATETIME' AND a.action <> 'skip' THEN format('Waitpoint %s is a wait.for or wait.until; use action skip', w.id)
    WHEN a.action NOT IN ('complete', 'timeout', 'skip') THEN 'action is complete, timeout or skip'
    WHEN a.action <> 'complete' AND a.output IS NOT NULL THEN 'The output argument is only used with action complete'
    WHEN NOT is_json(COALESCE(a.output, '{}')) THEN 'The output is not valid JSON'
    WHEN w.completed_at IS NOT NULL THEN format('Waitpoint %s is already %s', w.id, CASE WHEN w.output_is_error THEN 'timed out' ELSE 'completed' END) END AS problem,
  concat_ws(E'\n', CASE a.action WHEN 'complete' THEN format('Complete waitpoint token %s, which is waiting, with this output: %s', w.id, to_json(COALESCE(a.output, '{}')))
      WHEN 'timeout' THEN format('Complete waitpoint token %s, which is waiting, as timed out, the same as when its timeout passes.', w.id)
      ELSE format('Skip waitpoint %s, a wait.for or wait.until set to end at %s: it ends now instead.', w.id, iso(w.completes_at)) END,
    CASE WHEN waiting.total = 0 THEN 'No run is waiting on it now.' ELSE format('%s waiting on it go on now: %s%s.', CASE waiting.total WHEN 1 THEN 'The run' ELSE waiting.total || ' runs' END, waiting.shown,
      CASE WHEN waiting.total > 5 THEN format(' and %s more (set %s)', waiting.total - 5, waiting.mark) END) END,
    CASE a.action WHEN 'complete' THEN 'wait.forToken returns { ok: true } with this output, and the task code uses it.' WHEN 'timeout' THEN 'wait.forToken returns { ok: false } with a timeout error.' END,
    'It cannot be undone, and a run that waits on it later gets the same answer at once.') AS note,
  CASE a.action WHEN 'timeout' THEN 'true' ELSE '' END AS "isTimeout"
FROM asked a LEFT JOIN w ON true CROSS JOIN waiting
