UPDATE schedules s SET active = CAST(:active AS boolean) WHERE s.id = (SELECT f.id FROM find_schedule(:environmentId, :wanted) f)
RETURNING CAST(json_build_array(schedule_facts(s, :environmentId)) AS text) AS schedules
