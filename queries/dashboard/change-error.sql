-- Changes the state of an error; `found` is false when nothing failed that way.
SELECT change_error_group(:environmentId, :fingerprint, CASE said ->> 'action' WHEN 'resolve' THEN 'resolved' WHEN 'ignore' THEN 'ignored' ELSE 'unresolved' END, :userId,
  json_build_object('resolvedInVersion', NULLIF(said ->> 'resolvedInVersion', ''), 'duration', NULLIF(said ->> 'duration', ''), 'reason', NULLIF(said ->> 'reason', ''),
    'occurrenceRate', NULLIF(said ->> 'occurrenceRate', ''), 'totalOccurrences', NULLIF(said ->> 'totalOccurrences', ''))) IS NOT NULL AS found
FROM (SELECT CAST(:said AS jsonb) AS said) s
