-- The environment a schedule is for: one of the project that the person may use.
SELECT o.id FROM environments e JOIN environments o ON o.project_id = e.project_id AND o.id = COALESCE(NULLIF(:wanted, ''), e.id) WHERE e.id = :environmentId AND is_of_person(o.id, :userId)
