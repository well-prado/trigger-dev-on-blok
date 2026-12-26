-- One error can happen in more than one task, and each is a group of its own: a caller may say which. Without a task it is the
-- one where it happened last, as before.
DROP FUNCTION error_group_details(text, text);
CREATE FUNCTION error_group_details(environment text, error_id text, only_task text DEFAULT NULL) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', 'error_' || last.error_fingerprint, 'fingerprint', last.error_fingerprint, 'taskIdentifier', last.task, 'errorType', error_name(last.error),
    'errorMessage', error_message(last.error), 'count', seen.count, 'firstSeen', iso(seen.first), 'lastSeen', iso(seen.last),
    'affectedVersions', COALESCE((SELECT json_agg(version ORDER BY version_order(version) DESC) FROM (
      SELECT locked_version AS version FROM runs r WHERE r.environment_id = environment AND r.error_fingerprint = last.error_fingerprint AND locked_version IS NOT NULL
      GROUP BY 1 ORDER BY version_order(locked_version) DESC LIMIT 5) versions), '[]'),
    'status', COALESCE(g.status, 'unresolved'), 'resolvedAt', iso(g.resolved_at), 'resolvedInVersion', g.resolved_in_version, 'resolvedBy', g.resolved_by,
    'ignoredAt', iso(g.ignored_at), 'ignoredUntil', iso(g.ignored_until), 'ignoredReason', g.ignored_reason, 'ignoredByUserId', g.ignored_by,
    'ignoredUntilOccurrenceRate', g.ignored_until_rate, 'ignoredUntilTotalOccurrences', g.ignored_until_total)
  FROM (
    SELECT * FROM runs WHERE environment_id = environment AND error_fingerprint = regexp_replace(error_id, '^error_', '') AND (only_task IS NULL OR task = only_task) ORDER BY finished_at DESC LIMIT 1
  ) last
  CROSS JOIN LATERAL (
    SELECT count(*) AS count, min(finished_at) AS first, max(finished_at) AS last FROM runs r
    WHERE r.environment_id = environment AND r.error_fingerprint = last.error_fingerprint AND r.task = last.task
  ) seen
  LEFT JOIN error_groups g ON g.environment_id = environment AND g.fingerprint = last.error_fingerprint AND g.task = last.task
$$;

DROP FUNCTION change_error_group(text, text, text, text, json);
CREATE FUNCTION change_error_group(environment text, error_id text, state text, by_whom text, said json, only_task text DEFAULT NULL) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  found json := error_group_details(environment, error_id, only_task);
BEGIN
  IF found IS NULL THEN RETURN NULL; END IF;
  INSERT INTO error_groups (environment_id, task, fingerprint, status, resolved_at, resolved_in_version, resolved_by,
    ignored_at, ignored_until, ignored_reason, ignored_by, ignored_until_rate, ignored_until_total, ignored_at_count)
  SELECT environment, found ->> 'taskIdentifier', found ->> 'fingerprint', state,
    CASE WHEN resolved THEN now() END, CASE WHEN resolved THEN said ->> 'resolvedInVersion' END, CASE WHEN resolved THEN by_whom END,
    CASE WHEN ignored THEN now() END, CASE WHEN ignored THEN now() + CAST(said ->> 'duration' AS double precision) * interval '1 millisecond' END,
    CASE WHEN ignored THEN said ->> 'reason' END, CASE WHEN ignored THEN by_whom END, CASE WHEN ignored THEN CAST(said ->> 'occurrenceRate' AS double precision) END,
    CASE WHEN ignored THEN CAST(said ->> 'totalOccurrences' AS bigint) END,
    CASE WHEN ignored AND said ->> 'totalOccurrences' IS NOT NULL THEN CAST(found ->> 'count' AS bigint) END
  FROM (SELECT state = 'resolved' AS resolved, state = 'ignored' AS ignored) is_now
  ON CONFLICT (environment_id, fingerprint, task) DO UPDATE SET status = EXCLUDED.status, resolved_at = EXCLUDED.resolved_at, resolved_in_version = EXCLUDED.resolved_in_version,
    resolved_by = EXCLUDED.resolved_by, ignored_at = EXCLUDED.ignored_at, ignored_until = EXCLUDED.ignored_until, ignored_reason = EXCLUDED.ignored_reason,
    ignored_by = EXCLUDED.ignored_by, ignored_until_rate = EXCLUDED.ignored_until_rate, ignored_until_total = EXCLUDED.ignored_until_total,
    ignored_at_count = EXCLUDED.ignored_at_count, updated_at = now();
  RETURN error_group_details(environment, error_id, only_task);
END $$;
