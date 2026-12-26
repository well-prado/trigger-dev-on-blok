-- Makes the runs of a list, or of the items of a batch.
SELECT id, "isCached", claims FROM start_runs(:environmentId, CAST(:batchId AS text), CAST(:items AS jsonb))
