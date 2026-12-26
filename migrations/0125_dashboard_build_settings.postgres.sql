-- How a project is built, as its Integrations page keeps it: `triggerConfigFilePath`, `installCommand`, `preBuildCommand`.
ALTER TABLE projects ADD COLUMN build_settings jsonb NOT NULL DEFAULT '{}';
