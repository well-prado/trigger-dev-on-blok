-- The value a variable has in one environment. The value is always encrypted and bound to its place;
-- is_secret decides whether the API and the dashboard may show it again.
CREATE TABLE environment_variables (
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  name text NOT NULL,
  project_id text NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  sealed_value text NOT NULL,
  is_secret boolean NOT NULL DEFAULT false,
  available_in_runs boolean NOT NULL DEFAULT true,
  available_in_builds boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (environment_id, name),
  CHECK (available_in_runs OR available_in_builds)
);
CREATE INDEX environment_variables_project ON environment_variables (project_id, name);
