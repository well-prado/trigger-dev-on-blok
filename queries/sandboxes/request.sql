-- What to ask the cloud for.
SELECT sandbox_request(s, :team, :origin, :token, COALESCE(CAST(NULLIF(CAST(:diskMb AS text), '') AS integer), 2048)) AS body FROM sandboxes s WHERE s.name = :name
