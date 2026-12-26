-- The metadata of a run, and of its parent and root when they change too, held until the transaction ends.
SELECT r.id, r.metadata, r.metadata_type AS "metadataType", r.parent_id AS "parentId", r.root_id AS "rootId" FROM runs r
WHERE r.environment_id = :environmentId AND r.id IN (
  SELECT unnest(CASE WHEN CAST(:family AS boolean) THEN ARRAY[o.id, o.parent_id, o.root_id] ELSE ARRAY[o.id] END) FROM runs o WHERE o.id = :id
)
ORDER BY r.id FOR NO KEY UPDATE
