-- What the form of a schedule starts with. `goesTo` leads away from one the code declares, which the form cannot change.
SELECT CAST(schedule_form(e, CAST(:id AS text), :userId) AS jsonb) || jsonb_build_object('possibleTimezones', CAST(:timezones AS jsonb), 'showGenerateField', COALESCE(CAST(:model AS text), '') <> '') AS form,
  (SELECT environment_path(e.id) FROM find_schedule(e.id, :id) s WHERE s.type = 'DECLARATIVE') AS "goesTo", CAST(:id AS text) IS NULL OR EXISTS (SELECT 1 FROM find_schedule(e.id, :id) s WHERE s.id IS NOT NULL) AS found
FROM environments e WHERE e.id = :environmentId
