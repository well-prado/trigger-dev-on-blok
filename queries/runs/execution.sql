-- Where a run is now, as its worker asks, with what completed the waits it just came out of.
SELECT execution_message(r) AS execution FROM runs r WHERE r.id = :id AND may_run(:caller, r.environment_id, :said)
