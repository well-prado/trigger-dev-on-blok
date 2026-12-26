-- How far a run is.
SELECT r.finished_at IS NOT NULL AS "isFinished", iso(r.started_at) AS "startedAt", iso(r.finished_at) AS "completedAt" FROM runs r WHERE r.id = :id AND r.environment_id = :environmentId
