-- A time as the API writes it.
CREATE FUNCTION iso(at timestamptz) RETURNS text LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$$;

-- Accounts as Trigger.dev models them: an organization has members and projects, a project has one
-- environment per stage (a development one per member), and each environment has a secret key.
-- Users are blok_auth_users. A key is found by its SHA-256 and kept encrypted, because the CLI and
-- the dashboard show it again.
CREATE TABLE organizations (
  id text PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  company_url text,
  company_size text,
  max_projects integer NOT NULL DEFAULT 25,
  max_concurrency integer NOT NULL DEFAULT 300,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE TABLE organization_members (
  id text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  user_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('ADMIN', 'MEMBER')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, user_id)
);
CREATE INDEX organization_members_user ON organization_members (user_id);

CREATE TABLE projects (
  id text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  external_ref text NOT NULL UNIQUE,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  default_runtime text NOT NULL DEFAULT 'node-24',
  -- When its code was first seen: a new project's page waits for it.
  initialized_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE INDEX projects_organization ON projects (organization_id);

CREATE TABLE environments (
  id text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  project_id text NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  -- The owner of a development environment; the others belong to everyone.
  member_id text REFERENCES organization_members (id) ON DELETE SET NULL,
  parent_id text REFERENCES environments (id) ON DELETE CASCADE,
  slug text NOT NULL,
  type text NOT NULL CHECK (type IN ('DEVELOPMENT', 'STAGING', 'PREVIEW', 'PRODUCTION')),
  branch_name text,
  api_key_hash text NOT NULL UNIQUE,
  api_key_sealed text NOT NULL,
  max_concurrency integer NOT NULL DEFAULT 300,
  -- One queue keeps to `max_concurrency`; all of them together may go this many times over it.
  burst_factor numeric(4, 2) NOT NULL DEFAULT 2,
  paused boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CHECK ((type = 'DEVELOPMENT') OR member_id IS NULL)
);
CREATE UNIQUE INDEX environments_one_per_stage ON environments (project_id, slug, COALESCE(member_id, ''), COALESCE(branch_name, ''));

-- A personal access token acts as its user, on the API and in the CLI.
CREATE TABLE personal_tokens (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  name text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  token_hint text NOT NULL,
  -- Seconds without use after which the token stops working; null never.
  idle_timeout_seconds integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX personal_tokens_user ON personal_tokens (user_id);

-- One CLI login: the CLI makes it, a signed-in person approves it, and the CLI trades it once.
CREATE TABLE cli_logins (
  code_hash text PRIMARY KEY,
  code_challenge text NOT NULL,
  callback_port integer,
  approval_hash text,
  approved_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((approved_by IS NULL) = (approval_hash IS NULL))
);
