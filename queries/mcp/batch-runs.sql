-- The runs a batch made, in the order of its items, and the place the next ones begin at.
SELECT COALESCE(json_agg(json_build_object('id', r.id, 'task', r.task, 'status', run_status(r), 'error', left(error_message(r.error), 500)) ORDER BY i.place) FILTER (WHERE i.place <= i.skipped + i.size), '[]') AS runs,
  max(CAST(i.skipped + i.size AS text)) FILTER (WHERE i.place > i.skipped + i.size) AS "nextCursor"
FROM (SELECT b.run_id, row_number() OVER (ORDER BY b.index) AS place, p.skipped, p.size FROM batch_items b
  CROSS JOIN (SELECT CASE WHEN :cursor ~ '^\d{1,6}$' THEN CAST(:cursor AS integer) ELSE 0 END AS skipped, LEAST(CAST(:limit AS integer), 50) AS size) p WHERE b.batch_id = :id AND b.run_id IS NOT NULL) i
JOIN runs r ON r.id = i.run_id AND r.environment_id = :environmentId WHERE i.place > i.skipped AND i.place <= i.skipped + i.size + 1
