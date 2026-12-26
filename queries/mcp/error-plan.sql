-- What a change to a group of errors does, in the words its person approves, or why it cannot be done. Always one row.
WITH asked AS (SELECT CAST(:action AS text) AS action, CAST(:asked AS jsonb) AS said, CAST(:task AS text) AS task),
tasks AS (SELECT DISTINCT r.task FROM runs r WHERE r.environment_id = :environmentId AND r.error_fingerprint = regexp_replace(:errorId, '^error_', '')),
found AS (SELECT error_group_details(:environmentId, :errorId, (SELECT task FROM asked)) AS g),
k AS (
  SELECT concat_ws(' or ', 'until ' || (g ->> 'ignoredUntil'), format('until it occurs more than %s times a minute', g ->> 'ignoredUntilOccurrenceRate'), format('until it occurs %s more times', g ->> 'ignoredUntilTotalOccurrences')) AS before,
    concat_ws(' or ', 'for ' || (said ->> 'duration') || ' ms from when it is applied', format('until it occurs more than %s times a minute', said ->> 'occurrenceRate'), format('until it occurs %s more times', said ->> 'totalOccurrences')) AS after
  FROM found CROSS JOIN asked
)
SELECT CASE WHEN g IS NULL THEN 'Error not found in this environment. Use list_errors to see the errors in this environment'
    WHEN a.task IS NULL AND (SELECT count(*) FROM tasks) > 1 THEN format('Error %s occurs in more than one task: %s. Pass taskIdentifier to choose one', g ->> 'id', (SELECT string_agg(CAST(to_json(task) AS text), ', ' ORDER BY task) FROM tasks))
    WHEN a.action = 'ignored' AND g ->> 'status' = 'ignored' AND said ->> 'duration' IS NULL AND said ->> 'totalOccurrences' IS NULL AND g ->> 'ignoredUntil' IS NULL AND g ->> 'ignoredUntilTotalOccurrences' IS NULL
      AND CAST(said ->> 'occurrenceRate' AS double precision) IS NOT DISTINCT FROM CAST(g ->> 'ignoredUntilOccurrenceRate' AS double precision) AND NULLIF(said ->> 'reason', '') IS NOT DISTINCT FROM g ->> 'ignoredReason'
      THEN format('Error %s is already ignored with the same condition', g ->> 'id')
    WHEN a.action = 'unresolved' AND g ->> 'status' = 'unresolved' THEN format('Error %s is already unresolved', g ->> 'id') END AS problem,
  concat_ws(E'\n', format('Error group %s of task %s, currently %s.', g ->> 'id', g -> 'taskIdentifier', g ->> 'status'), format('Error: %s %s', g -> 'errorType', to_json(left(g ->> 'errorMessage', 1000))),
    CASE g ->> 'status' WHEN 'ignored' THEN format('Its ignore setting (ignored %s) is %s.', COALESCE(NULLIF(k.before, ''), 'indefinitely'), CASE a.action WHEN 'ignored' THEN 'replaced' ELSE 'removed' END)
      WHEN 'resolved' THEN format('It is resolved since %s; that is %s.', g ->> 'resolvedAt', CASE a.action WHEN 'resolved' THEN 'replaced' ELSE 'removed' END) END,
    CASE a.action WHEN 'resolved' THEN 'It becomes resolved now, recorded as resolved by you. If it occurs again, an error alert is sent as a regression and it becomes unresolved.'
      WHEN 'ignored' THEN format('It becomes ignored now, recorded as ignored by you, %s. No error alerts are sent for it while it is ignored.', COALESCE(NULLIF(k.after, ''), 'indefinitely'))
      ELSE 'It becomes unresolved.' END) AS note
FROM found CROSS JOIN asked a CROSS JOIN k
