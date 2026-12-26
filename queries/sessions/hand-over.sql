-- A run hands its session over to a new one. Only a secret key says how far its reply was.
SELECT (a).* FROM hand_session_over(:environmentId, :session, CAST(:asked AS json) ->> 'callingRunId', CAST(:asked AS json) ->> 'reason', CASE WHEN :role <> 'public' THEN CAST(:asked AS json) -> 'handover' END,
  CAST(:asked AS json) ->> 'externalDeploymentId') a
