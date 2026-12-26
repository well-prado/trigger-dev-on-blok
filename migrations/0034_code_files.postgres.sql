-- The source files a version of the code came with, as the CLI sends them: deflated, in base64. A file that did not change
-- between two versions of a project is kept once.
CREATE TABLE code_files (
  id text PRIMARY KEY DEFAULT new_id('file_'),
  project_id text NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  content_hash text NOT NULL,
  path text NOT NULL,
  contents text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, content_hash)
);
CREATE TABLE worker_files (
  worker_id text NOT NULL REFERENCES workers (id) ON DELETE CASCADE,
  file_id text NOT NULL REFERENCES code_files (id) ON DELETE CASCADE,
  tasks text[] NOT NULL,
  PRIMARY KEY (worker_id, file_id)
);
CREATE INDEX worker_files_file ON worker_files (file_id);

-- Called by store_worker (0009).
CREATE FUNCTION store_files(worker workers, files jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  project text := (SELECT project_id FROM environments WHERE id = worker.environment_id);
BEGIN
  INSERT INTO code_files (project_id, content_hash, path, contents)
  SELECT DISTINCT ON (f."contentHash") project, f."contentHash", f."filePath", f.contents
  FROM jsonb_to_recordset(files) AS f ("contentHash" text, "filePath" text, contents text) ORDER BY f."contentHash"
  ON CONFLICT (project_id, content_hash) DO NOTHING;
  INSERT INTO worker_files (worker_id, file_id, tasks)
  SELECT worker.id, c.id, ARRAY(SELECT DISTINCT task FROM jsonb_array_elements(files) AS f, jsonb_array_elements_text(f -> 'taskIds') AS task WHERE f ->> 'contentHash' = c.content_hash ORDER BY task)
  FROM code_files c WHERE c.project_id = project AND c.content_hash IN (SELECT f ->> 'contentHash' FROM jsonb_array_elements(files) AS f);
END
$$;

-- The variables of a build's sync that builds may not read: the page of the deployment says they were left out.
ALTER TABLE deployments ADD COLUMN skipped_variables text[] NOT NULL DEFAULT '{}';

-- Adds what one more report says to those before it. False when there is no such deployment.
CREATE FUNCTION report_skipped_variables(environment text, deployment text, synced text[], synced_above text[]) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
  above text := (SELECT parent_id FROM environments WHERE id = environment);
  skipped text[];
BEGIN
  WITH own AS (SELECT name, available_in_builds AS built FROM environment_variables WHERE environment_id = environment),
  upper AS (SELECT name, available_in_builds AS built FROM environment_variables WHERE environment_id = above)
  SELECT array_agg(DISTINCT s.name) INTO skipped FROM (
    -- A branch reads the variables of the environment above it that it does not have itself.
    SELECT name FROM (SELECT * FROM own UNION ALL SELECT * FROM upper WHERE name NOT IN (SELECT name FROM own)) e WHERE name = ANY (synced) AND NOT built
    UNION ALL
    SELECT name FROM upper WHERE name = ANY (synced_above) AND NOT built AND name NOT IN (SELECT name FROM own WHERE built AND name = ANY (synced))
  ) s;
  UPDATE deployments d SET skipped_variables = ARRAY(SELECT DISTINCT unnest(d.skipped_variables || skipped) ORDER BY 1)
  WHERE d.environment_id = environment AND d.id = deployment;
  RETURN FOUND;
END
$$;
