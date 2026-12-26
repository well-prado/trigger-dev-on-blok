-- Records in the protocol of S2 for a stream of a session; no row when there is no such stream.
SELECT ack FROM (SELECT write_s2_records(:environmentId, :stream, COALESCE(CAST(:format AS text), 'raw'), CAST(:records AS json)) AS ack) w WHERE ack IS NOT NULL
