-- `trigger dev` is ending: its runs are canceled at once, because no worker is left to say they stopped. Null outside development, where nothing is canceled.
SELECT CASE WHEN (SELECT type FROM environments WHERE id = :environmentId) = 'DEVELOPMENT' THEN cancel_runs(ARRAY(SELECT id FROM runs WHERE environment_id = :environmentId AND id IN (SELECT jsonb_array_elements_text(CAST(:ids AS jsonb)))),
  'Dev session ended (CLI exited)', true) END AS canceled
