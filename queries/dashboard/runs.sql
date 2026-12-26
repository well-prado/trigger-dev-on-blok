-- One page of the runs of an environment, with the filters of the address.
SELECT json_build_object('data', runs_page(e.id, CAST(:asked AS jsonb), 25), 'currentVersion', current_version(e), 'rootOnlyDefault', COALESCE(a.asked ->> 'rootOnly' = 'true', false),
  'filters', runs_filters(asked) || jsonb_build_object('direction', asked ->> 'direction', 'cursor', asked ->> 'cursor', 'taskKinds', asked_list(asked, 'sources')),
  'canCancelRuns', true, 'canReplayRuns', true) AS page
FROM environments e CROSS JOIN (SELECT CAST(:asked AS jsonb) AS asked) a WHERE e.id = :environmentId
