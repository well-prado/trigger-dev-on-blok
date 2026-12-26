-- An attempt ended: the run ends with it, tries again in the same process, or goes back to its queue. Nothing changes when
-- the run is no longer where its worker saw it.
UPDATE runs r SET snapshot_id = DEFAULT, execution_status = :next, status = COALESCE(CAST(:status AS text), r.status), note = :note, output = :output, output_type = :outputType,
  error = CASE WHEN r.execution_status = 'PENDING_CANCEL' THEN r.error ELSE CAST(:error AS json) END, ready_at = COALESCE(CAST(:readyAt AS timestamptz), r.ready_at),
  failed_attempt = CASE WHEN :next = 'FINISHED' THEN r.failed_attempt ELSE r.attempt END, lost_error = CAST(:lostError AS json),
  machine = COALESCE(CAST(:machine AS text), r.machine), duration_ms = r.duration_ms + CAST(:durationMs AS integer)
WHERE r.id = :id AND r.snapshot_id = :snapshotId AND r.environment_id = :environmentId
RETURNING run_message(r) AS run, snapshot_message(r) AS snapshot
