-- A widget as it is after some changes, to be checked before they are written; null when there is none.
SELECT EXISTS (SELECT FROM query_dashboards d WHERE d.id = :dashboardId AND d.organization_id = e.organization_id) AS known,
  (SELECT CAST(w || (CAST(:changes AS jsonb) - 'revision') AS json) FROM query_dashboards d, jsonb_array_elements(d.widgets) w
    WHERE d.id = :dashboardId AND d.organization_id = e.organization_id AND w ->> 'id' = :widgetId) AS widget
FROM environments e WHERE e.id = :environmentId
