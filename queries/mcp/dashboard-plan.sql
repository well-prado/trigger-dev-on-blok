-- What a change to a dashboard does, in the words its person approves, or why it cannot be done. `widgets` are all it will have, and `widget` is one as it will be; both were checked.
-- The revision is part of the words: a dashboard that changed meanwhile is asked about anew. Always one row.
WITH asked AS (SELECT CAST(:action AS text) AS action, regexp_replace(:title, '^\s+|\s+$', '', 'g') AS title, CAST(:description AS text) AS description, CAST(:widgets AS jsonb) AS widgets, CAST(:widget AS jsonb) -> 0 AS widget),
d AS (SELECT q.*, iso(q.updated_at) AS revision, jsonb_array_length(q.widgets) AS size FROM query_dashboards q WHERE q.id = :dashboardId AND q.organization_id = (SELECT organization_id FROM environments WHERE id = :environmentId)),
old AS (SELECT w FROM d, jsonb_array_elements(d.widgets) w WHERE w ->> 'id' = CAST(:widgetId AS text)),
changes AS (
  SELECT string_agg(format('%s: %s → %s', what, COALESCE(before, 'null'), COALESCE(after, 'null')), E'\n' ORDER BY place) AS lines FROM asked LEFT JOIN d ON true LEFT JOIN old ON true CROSS JOIN LATERAL (VALUES
    (1, 'Title', to_jsonb(d.title), CASE WHEN action <> 'widget' THEN to_jsonb(asked.title) END), (2, 'Description', to_jsonb(d.description), to_jsonb(asked.description)),
    (3, 'Title of the widget', old.w -> 'title', asked.widget -> 'title'), (4, 'Query', old.w -> 'query', asked.widget -> 'query'), (5, 'Display', old.w -> 'display', asked.widget -> 'display'),
    (6, 'Fill gaps', old.w -> 'fillGaps', asked.widget -> 'fillGaps'), (7, 'Position', old.w -> 'position', asked.widget -> 'position')) c (place, what, before, after)
  WHERE after IS NOT NULL AND before IS DISTINCT FROM after
)
SELECT CASE WHEN d.id IS NULL THEN 'Dashboard not found. Use list_dashboards to see the dashboards of this organization'
    WHEN action = 'widget' AND old.w IS NULL THEN format('Widget %s not found on this dashboard', to_json(CAST(:widgetId AS text)))
    WHEN action = 'update' AND asked.title IS NULL AND asked.description IS NULL THEN 'No changes given'
    WHEN action IN ('update', 'widget') AND changes.lines IS NULL THEN CASE action WHEN 'update' THEN 'This dashboard already has this title and description' ELSE 'This widget already has these values' END END AS problem,
  concat_ws(E'\n', format(CASE action WHEN 'delete' THEN 'Delete dashboard %s (%s) and its %s widgets for everyone in the organization. This cannot be undone. Your own side-menu favorites that lead to it are removed.'
      WHEN 'widgets' THEN 'Replace all widgets of dashboard %s (%s), which has %s.' WHEN 'widget' THEN 'Change one widget of dashboard %s (%s), which has %s. The others stay as they are.' ELSE 'Change dashboard %s (%s). Its %s widgets stay as they are.' END, to_json(d.title), d.id, d.size),
    CASE action WHEN 'widget' THEN 'Widget ' || (old.w ->> 'id') || ', ' || (old.w -> 'title') END, changes.lines,
    CASE action WHEN 'widgets' THEN 'It then has: ' || COALESCE((SELECT string_agg(CAST(w -> 'title' AS text), ', ' ORDER BY n) FROM jsonb_array_elements(asked.widgets) WITH ORDINALITY x (w, n)), 'none') END,
    format('Revision %s: if it changes before this runs, the call asks again.', d.revision)) AS note,
  d.id, d.revision, d.organization_id AS "organizationId", :origin || environment_path(:environmentId) || '/dashboards/custom/' || d.id AS url
FROM asked LEFT JOIN d ON true LEFT JOIN old ON true LEFT JOIN changes ON true
