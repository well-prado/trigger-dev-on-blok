-- What pausing or resuming an environment does, in the words its person approves, or why it cannot be done.
SELECT CASE WHEN e.archived_at IS NOT NULL THEN 'This branch is archived'
    WHEN e.type = 'PREVIEW' AND e.parent_id IS NULL THEN 'The preview environment itself runs nothing. Pass branch to choose a preview branch'
    WHEN e.paused AND CAST(:paused AS boolean) THEN 'This environment is already paused'
    WHEN NOT e.paused AND NOT CAST(:paused AS boolean) THEN 'This environment is not paused' END AS problem,
  CASE WHEN CAST(:paused AS boolean) THEN E'Pause the environment.\nNo new run starts in any of its queues: queued runs and runs triggered later wait until it is resumed.\nRuns already executing are not stopped; they finish normally.\nIt stays paused, including through deploys, until it is resumed.'
    ELSE format(E'Resume the environment.\nQueued runs start again, up to its concurrency limit of %s.\nQueues that are paused on their own stay paused.', e.max_concurrency) END AS note
FROM environments e WHERE e.id = :environmentId
