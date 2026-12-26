-- What the test page is told: where the run it started or the items it buffered are, or what became of the template.
SELECT CASE WHEN jsonb_array_length(CAST(:started AS jsonb)) > 0 THEN json_build_object('toast', json_build_object('message', 'Test run created', 'type', 'success'), 'redirectTo', CAST(:started AS jsonb) -> 0 ->> 'path')
  WHEN jsonb_array_length(b.done) > 0 THEN json_build_object('toast', json_build_object('message', (b.done -> 0 ->> 'count') || CASE b.done -> 0 ->> 'count' WHEN '1' THEN ' item' ELSE ' items' END || ' buffered. The run appears when the window closes.', 'type', 'success'),
    'redirectTo', environment_path(:environmentId) || '/tasks/buffered/' || url_encoded(:task))
  WHEN CAST(:done AS boolean) THEN json_strip_nulls(json_build_object('success', true, 'formAction', CAST(:action AS text), 'templateLabel', CAST(:label AS text)))
  ELSE json_build_object('toast', json_build_object('message', CASE CAST(:action AS text) WHEN 'delete-template' THEN 'Failed to delete template' ELSE 'Failed to create template' END, 'type', 'error')) END AS answer
FROM (SELECT CAST(:buffered AS jsonb) AS done) b
