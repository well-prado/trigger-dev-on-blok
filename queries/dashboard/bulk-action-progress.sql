-- What changes of an action over many runs while it goes on.
SELECT json_build_object('status', b.status, 'totalCount', b.total, 'successCount', b.succeeded, 'failureCount', b.failed, 'completedAt', iso(b.completed_at), 'updatedAt', iso(b.moved_at),
  'alreadyFinished', CASE b.type WHEN 'CANCEL' THEN s."alreadyFinished" ELSE 0 END, 'unclassified', CASE b.type WHEN 'CANCEL' THEN s.unclassified ELSE 0 END) AS progress
FROM bulk_actions b CROSS JOIN LATERAL bulk_action_failures_split(b) s WHERE b.id = :id AND b.environment_id = :environmentId
