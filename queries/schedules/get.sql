SELECT CAST(json_build_array(schedule_facts(s, :environmentId)) AS text) AS schedules FROM find_schedule(:environmentId, :wanted) s WHERE s.id IS NOT NULL
