-- What is too big for a row, and the memory of a chat, are files. A worker sends and gets them itself, with a signed address
-- that lives for minutes. A pointer to one is `env/<environment>/<path>`, so it says whose it is wherever it goes; a bare path,
-- as older SDKs send, is the caller's own.
CREATE FUNCTION find_packet(environment text, pointer text, OUT key text, OUT storage_path text, OUT status integer, OUT problem text) LANGUAGE sql IMMUTABLE AS $$
  WITH read AS (SELECT regexp_replace(pointer, '^[a-z0-9]+://', '') AS path),
  judged AS (SELECT path, starts_with(path, 'env/') AS full_path,
    path ~ '\\' OR path ~ '(^|/)(\.\.?)?(/|$)' OR path ~* '(^|/)(\.|%2e){1,2}(/|$)' OR path ~* '%2f' OR length(path) > 900 AS unsafe FROM read),
  owned AS (SELECT unsafe, full_path AND NOT starts_with(path, 'env/' || environment || '/') AS other, CASE WHEN full_path THEN path ELSE 'env/' || environment || '/' || path END AS path FROM judged)
  SELECT CASE WHEN NOT unsafe AND NOT other THEN 'packets/' || path END, CASE WHEN NOT unsafe AND NOT other THEN path END,
    CASE WHEN unsafe THEN 400 WHEN other THEN 403 END, CASE WHEN unsafe THEN 'Invalid packet storage path' WHEN other THEN 'This packet belongs to another environment.' END
  FROM owned
$$;

-- Where a session keeps the memory of its chat.
CREATE FUNCTION session_snapshot(s sessions) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT 'packets/env/' || s.environment_id || '/sessions/' || s.id || '/snapshot.json'
$$;
