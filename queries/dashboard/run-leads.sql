-- Where the address of a run leads: null when its page is there. A run of another environment of the project is shown in that
-- one, and a page opened from outside begins with the run's own span chosen.
SELECT r.id IS NOT NULL AS "isHere", CASE
    WHEN r.environment_id <> :environmentId THEN environment_path(r.environment_id) || '/runs/' || r.id || '?span=' || r.span_id
    WHEN COALESCE(:span, '') = '' AND CAST(:visit AS text) IS NULL THEN environment_path(r.environment_id) || '/runs/' || r.id || '?'
      || COALESCE((SELECT string_agg(url_encoded(key) || '=' || url_encoded(value), '&') || '&' FROM json_each_text(CAST(:asked AS json)) WHERE key <> 'span'), '') || 'span=' || r.span_id
  END AS path
FROM environments e LEFT JOIN (runs r JOIN environments o ON o.id = r.environment_id) ON r.id = :id AND o.project_id = e.project_id AND (r.environment_id = e.id OR is_of_person(r.environment_id, :userId))
WHERE e.id = :environmentId
