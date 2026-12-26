-- What a new rule for archiving preview branches does, in the words its person approves, or why it cannot be done. Without
-- `said.excluded` the branches it spares stay the same. `change` is what the page of the branches asks for the same.
WITH root AS (
  SELECT r.* FROM environments here JOIN environments r ON r.project_id = here.project_id AND r.type = 'PREVIEW' AND r.parent_id IS NULL AND r.archived_at IS NULL WHERE here.id = :environmentId
), next AS (
  SELECT CAST(:days AS integer) AS days, ARRAY(SELECT jsonb_array_elements_text(CAST(:said AS jsonb) -> 'excluded')) AS given, CAST(:said AS jsonb) -> 'excluded' IS NULL AS keeps
), rule AS (SELECT n.days, CASE WHEN n.keeps THEN r.never_archived ELSE n.given END AS excluded, r.id FROM next n LEFT JOIN root r ON true),
change AS (SELECT json_build_object('environmentId', id, 'enabled', CASE WHEN days IS NOT NULL THEN 'on' END, 'days', CAST(days AS text), 'excludedBranches', array_to_string(excluded, E'\n')) AS c FROM rule),
told AS (SELECT change_archiving(CAST(c AS jsonb), :userId) AS t FROM change)
SELECT CASE WHEN root.id IS NULL THEN 'This project has no branchable preview environment. Enable preview branches in the dashboard first'
    WHEN rule.excluded::text ~ E'\n' THEN 'Enter 1–365 days and up to 100 valid branch names'
    WHEN t ->> 'ok' = 'false' THEN rtrim(t ->> 'error', '.')
    WHEN root.archive_after_days IS NOT DISTINCT FROM rule.days AND root.never_archived @> rule.excluded AND rule.excluded @> root.never_archived THEN 'Automatic archiving of preview branches is already set this way' END AS problem,
  concat_ws(E'\n', format('Change automatic archiving of preview branches from %s to %s.', COALESCE(root.archive_after_days || ' days without a deployment', 'off'), COALESCE(rule.days || ' days without a deployment', 'off')),
    format('Never archived: %s.', COALESCE((SELECT string_agg(CAST(to_json(b) AS text), ', ') FROM unnest(rule.excluded) b), 'none')),
    CASE WHEN rule.days IS NULL THEN 'No branch is archived automatically after this.' ELSE format('%s branches are past that age already and are archived within minutes. Archiving cannot be undone.', t ->> 'count') END) AS note,
  json_strip_nulls(c) AS change
FROM rule CROSS JOIN change CROSS JOIN told LEFT JOIN root ON true
