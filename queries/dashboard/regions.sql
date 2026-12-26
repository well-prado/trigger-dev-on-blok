-- The regions the runs of a project may go to.
SELECT json_build_object('regions', project_regions(e.project_id), 'isPaying', false) AS page FROM environments e WHERE e.id = :environmentId
