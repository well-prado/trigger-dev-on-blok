-- Sets or clears from which version on sessions move to the current deployment. The sentence says what happened.
WITH was AS (SELECT (SELECT t.version FROM skew_thresholds t WHERE t.environment_id = :environmentId AND t.task = COALESCE(:task, '')) AS version),
done AS MATERIALIZED (SELECT was.version AS was, change_skew_threshold(:environmentId, COALESCE(:task, ''), CASE WHEN :intent = 'set' THEN :version END, 'user') AS refused FROM was)
SELECT refused ->> 'problem' AS problem, CASE WHEN :intent = 'set' AND :task <> '' THEN format('Set %s as the skew protection threshold for %s. Its older sessions move to the current deployment the next time they''re used.', :version, :task)
  WHEN :intent = 'set' THEN format('Set %s as the skew protection threshold. Older sessions move to the current deployment the next time they''re used.', :version)
  WHEN was IS NOT NULL THEN format('Cleared the %s (%s).', n.name, was) ELSE format('There was no %s to clear.', n.name) END AS said, sign_threshold_changes(:environmentId, :userId, NULL)
FROM done CROSS JOIN LATERAL (SELECT 'skew protection threshold' || CASE WHEN :task <> '' THEN ' for ' || :task ELSE '' END AS name) n
