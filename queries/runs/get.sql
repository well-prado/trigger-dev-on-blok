-- A run as its page shows it. What is kept in a file is told apart: `files` holds where, for a signed address to it.
SELECT run_details(r, CAST(:version AS text)) AS run, present_members(json_build_object(
  'payloadPresignedUrl', CASE WHEN r.payload_type = 'application/store' THEN (find_packet(r.environment_id, r.payload)).key END,
  'outputPresignedUrl', CASE WHEN r.output_type = 'application/store' THEN (find_packet(r.environment_id, r.output)).key END)) AS files
FROM runs r WHERE r.id = :id AND r.environment_id = :environmentId
