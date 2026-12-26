-- Does what a button of the concurrency page asks.
SELECT done ->> 'done' AS done, done ->> 'problem' AS problem,
  -- Putting away the only one of a page would leave it empty: back to the one before.
  CASE WHEN CAST(:asked AS jsonb) ->> 'lastOnPage' = 'true' AND CAST(:asked AS jsonb) ->> 'action' = 'queue-archive' AND COALESCE(:showArchived, '') <> 'true' AND CAST(:page AS integer) > 1 AND done ->> 'done' IS NOT NULL
    THEN environment_path(:environmentId) || '/concurrency?page=' || CAST(:page AS integer) - 1 END AS "goesTo"
FROM manage_queue(:environmentId, :userId, CAST(:asked AS jsonb)) done
