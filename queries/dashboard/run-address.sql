-- Where an address with only a run's id leads. Whoever may not see the run is told the same as when there is none.
SELECT COALESCE(environment_path(r.environment_id) || '/runs/' || r.id || '?span=' || r.span_id, '/') AS path,
  CASE WHEN r.id IS NULL THEN json_build_object('message', 'Run either doesn''t exist or you don''t have permission to view it', 'type', 'error', 'options', json_build_object('ephemeral', false)) END AS toast
FROM (SELECT) one LEFT JOIN runs r ON r.id = :id AND is_of_person(r.environment_id, :userId)
