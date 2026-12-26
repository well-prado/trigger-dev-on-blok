-- Dashboards of questions in TRQL that people make, one set for an organization. The ones that come with the server are in code
-- (nodes/v1/query-dashboards/lib).
CREATE TABLE query_dashboards (
  id text PRIMARY KEY DEFAULT new_id('dashboard_'),
  organization_id text NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  -- Where it was made.
  project_id text NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  owner_id text,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  -- [{"id", "title", "query", "display", "fillGaps"?, "position": {"x", "y", "w", "h"}}], on 12 columns.
  widgets jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', now()),
  -- Said to callers as the revision, so no two changes have the same.
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', now())
);
CREATE INDEX query_dashboards_organization ON query_dashboards (organization_id, created_at DESC);

CREATE FUNCTION dashboard_object(d query_dashboards) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', d.id, 'title', d.title, 'description', d.description, 'revision', iso(d.updated_at), 'createdAt', iso(d.created_at), 'updatedAt', iso(d.updated_at),
    'widgets', (SELECT COALESCE(json_agg(w ORDER BY CAST(w -> 'position' ->> 'y' AS integer), CAST(w -> 'position' ->> 'x' AS integer), n), '[]') FROM jsonb_array_elements(d.widgets) WITH ORDINALITY AS all_widgets (w, n)))
$$;

-- As the list of dashboards tells of one.
CREATE FUNCTION dashboard_summary(d query_dashboards) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('key', d.id, 'title', d.title, 'type', 'custom', 'description', d.description,
    'widgets', (SELECT COALESCE(json_agg(json_build_object('id', w -> 'id', 'title', w -> 'title', 'query', w -> 'query', 'type', w -> 'display' -> 'type') ORDER BY n), '[]')
      FROM jsonb_array_elements(d.widgets) WITH ORDINALITY AS all_widgets (w, n) WHERE w -> 'display' ->> 'type' <> 'title'))
$$;

-- Gives a place to each widget that has none: the one it had before, or below all that have one, over the whole width.
CREATE FUNCTION place_widgets(widgets jsonb, before jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  WITH known AS (
    SELECT n, w, COALESCE(w -> 'position', (SELECT b -> 'position' FROM jsonb_array_elements(before) b WHERE b -> 'id' = w -> 'id')) AS place,
      CASE WHEN w -> 'display' ->> 'type' = 'title' THEN 2 ELSE 15 END AS height
    FROM jsonb_array_elements(widgets) WITH ORDINALITY AS all_widgets (w, n)
  ), placed AS (
    SELECT n, w, place, height, (SELECT COALESCE(max(CAST(place ->> 'y' AS integer) + CAST(place ->> 'h' AS integer)), 0) FROM known)
      + COALESCE(sum(height) FILTER (WHERE place IS NULL) OVER (ORDER BY n ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS y
    FROM known
  )
  SELECT COALESCE(jsonb_agg(w || jsonb_build_object('position', COALESCE(place, jsonb_build_object('x', 0, 'y', y, 'w', 12, 'h', height))) ORDER BY n), '[]') FROM placed
$$;

-- One change to a dashboard: what is null stays. `replaced` is every widget it has from now on, `added` and `changed` one widget
-- whole, `removed` the id of one. The answer is the dashboard, or {"problem", "message"}.
CREATE FUNCTION change_dashboard(organization text, dashboard text, seen text, new_title text, new_description text, replaced jsonb, added jsonb, changed jsonb, removed text)
RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  d query_dashboards;
  one text := COALESCE(added ->> 'id', changed ->> 'id', removed);
  there boolean;
BEGIN
  SELECT * INTO d FROM query_dashboards q WHERE q.id = dashboard AND q.organization_id = organization FOR UPDATE;
  IF NOT FOUND THEN
    RETURN json_build_object('problem', 'not_found', 'message', 'Dashboard not found');
  ELSIF seen <> iso(d.updated_at) THEN
    RETURN json_build_object('problem', 'conflict', 'message', 'Dashboard was modified by another request. Fetch it again and retry with the new revision.');
  END IF;
  there := EXISTS (SELECT FROM jsonb_array_elements(d.widgets) w WHERE w ->> 'id' = one);
  IF added IS NOT NULL AND there THEN
    RETURN json_build_object('problem', 'conflict', 'message', format('A widget with id "%s" already exists', one));
  ELSIF added IS NULL AND one IS NOT NULL AND NOT there THEN
    RETURN json_build_object('problem', 'not_found', 'message', 'Widget not found');
  END IF;
  d.widgets := CASE
    WHEN replaced IS NOT NULL THEN place_widgets(replaced, d.widgets)
    WHEN added IS NOT NULL THEN place_widgets(d.widgets || added, '[]')
    WHEN one IS NOT NULL THEN (SELECT COALESCE(jsonb_agg(CASE WHEN w ->> 'id' = one THEN changed ELSE w END ORDER BY n), '[]')
      FROM jsonb_array_elements(d.widgets) WITH ORDINALITY AS all_widgets (w, n) WHERE removed IS NULL OR w ->> 'id' <> removed)
    ELSE d.widgets END;
  UPDATE query_dashboards q SET title = COALESCE(new_title, q.title), description = COALESCE(new_description, q.description), widgets = d.widgets,
    updated_at = GREATEST(date_trunc('milliseconds', clock_timestamp()), q.updated_at + interval '1 millisecond')
  WHERE q.id = d.id RETURNING * INTO d;
  RETURN dashboard_object(d);
END $$;
