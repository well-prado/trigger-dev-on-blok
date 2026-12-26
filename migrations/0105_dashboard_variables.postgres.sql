-- What the environment variables pages read and change.
ALTER TABLE environment_variables ADD COLUMN version integer NOT NULL DEFAULT 1;
-- The person who last changed the value in the dashboard; null when a key of the API did.
ALTER TABLE environment_variables ADD COLUMN updated_by text;

-- `dashboard.person` is set by the dashboard's own changes, for the length of their transaction.
CREATE FUNCTION count_variable_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_by := NULLIF(current_setting('dashboard.person', true), '');
  IF TG_OP = 'UPDATE' THEN NEW.version := OLD.version + 1; END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER environment_variables_version BEFORE INSERT OR UPDATE ON environment_variables FOR EACH ROW EXECUTE FUNCTION count_variable_change();

-- What a person asked the "Needs attention" page to stop saying about a key.
CREATE TABLE environment_variable_ignores (
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  name text NOT NULL,
  reason text NOT NULL CHECK (reason IN ('empty', 'missing', 'oidc')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (environment_id, name, reason)
);

CREATE FUNCTION environment_title(e environments) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(e.branch_name, CASE e.type WHEN 'PRODUCTION' THEN 'Production' WHEN 'STAGING' THEN 'Staging' WHEN 'DEVELOPMENT' THEN 'Development' ELSE 'Preview' END)
$$;

-- The environments of a project a person sees variables of: everyone's shared ones and their own development ones, none archived.
CREATE FUNCTION variable_environments(project text, person text) RETURNS SETOF environments LANGUAGE sql STABLE AS $$
  SELECT e.* FROM environments e LEFT JOIN organization_members m ON m.id = e.member_id
  WHERE e.project_id = project AND e.archived_at IS NULL AND (e.type <> 'DEVELOPMENT' OR m.user_id = person)
$$;

-- The variables of a project, or one of them, in the environments a person sees. The values come apart, sealed, in the same order.
CREATE FUNCTION variables_known(here environments, person text, only_name text, OUT known json, OUT sealed json) LANGUAGE sql STABLE AS $$
  WITH shown AS (SELECT e.* FROM variable_environments(here.project_id, person) e),
  stored AS (SELECT v.* FROM environment_variables v JOIN shown e ON e.id = v.environment_id WHERE only_name IS NULL OR v.name = only_name)
  SELECT json_build_object(
    'environments', (SELECT json_agg(json_build_object('id', e.id, 'slug', e.slug, 'type', e.type, 'isBranchableEnvironment', e.type IN ('DEVELOPMENT', 'PREVIEW') AND e.parent_id IS NULL, 'branchName', e.branch_name, 'parentEnvironmentId', e.parent_id)
      ORDER BY array_position('{DEVELOPMENT,STAGING,PREVIEW,PRODUCTION}', e.type), e.parent_id IS NOT NULL, e.branch_name, e.created_at) FROM shown e),
    'hasStaging', EXISTS (SELECT 1 FROM shown e WHERE e.type = 'STAGING'), 'current', json_build_object('id', here.id, 'type', here.type),
    'variables', COALESCE((SELECT json_agg(json_build_object('name', v.name, 'environmentId', v.environment_id, 'isSecret', v.is_secret, 'inRuns', v.available_in_runs, 'inBuilds', v.available_in_builds, 'version', v.version, 'updatedAt', iso(v.updated_at),
      'updatedBy', CASE WHEN v.updated_by IS NOT NULL THEN json_build_object('id', v.updated_by, 'name', COALESCE(person_name(v.updated_by), 'Unknown'), 'avatarUrl', NULL) END) ORDER BY v.name COLLATE "C", v.environment_id) FROM stored v), '[]'),
    'ignores', COALESCE((SELECT json_agg(json_build_object('name', i.name, 'environmentId', i.environment_id, 'reason', i.reason, 'createdAt', iso(i.created_at), 'createdBy', json_build_object('name', COALESCE(person_name(i.created_by), 'Unknown'), 'avatarUrl', NULL)))
      FROM environment_variable_ignores i JOIN shown e ON e.id = i.environment_id), '[]')),
    COALESCE((SELECT json_agg(json_build_object('ciphertext', v.sealed_value, 'aad', v.environment_id || '/' || v.name) ORDER BY v.name COLLATE "C", v.environment_id) FROM stored v), '[]')
$$;

-- Why a person may not change the variables of an environment, or null.
CREATE FUNCTION variable_refusal(project text, environment text, person text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN e.id IS NULL OR e.archived_at IS NOT NULL THEN 'missing' WHEN e.type = 'DEVELOPMENT' AND NOT EXISTS (SELECT 1 FROM organization_members m WHERE m.id = e.member_id AND m.user_id = person) THEN 'elsewhere' END
  FROM (SELECT 1) one LEFT JOIN environments e ON e.id = environment AND e.project_id = project
$$;

CREATE FUNCTION names_listed(names text[]) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT array_to_string(names[1:5], ', ') || CASE WHEN cardinality(names) > 5 THEN format(' and %s more', cardinality(names) - 5) ELSE '' END
$$;

-- Whether a change asked for in the variables pages can be made, and the values a copy takes, still sealed.
CREATE FUNCTION asked_variable_change(project text, asked jsonb, person text) RETURNS json LANGUAGE plpgsql STABLE AS $$
DECLARE
  refusal text;
  origin environments;
  target environments;
  names text[];
  missing text[];
BEGIN
  IF asked ->> 'action' IN ('edit', 'delete') THEN
    refusal := variable_refusal(project, asked ->> 'environmentId', person);
    RETURN json_build_object('problem', CASE WHEN refusal = 'missing' THEN 'Environment not found' WHEN refusal IS NOT NULL THEN 'This environment is not writable by you.'
      WHEN NOT EXISTS (SELECT 1 FROM environment_variables v WHERE v.project_id = project AND v.name = asked ->> 'id') THEN 'Environment variable not found'
      WHEN NOT EXISTS (SELECT 1 FROM environment_variables v WHERE v.environment_id = asked ->> 'environmentId' AND v.name = asked ->> 'id') THEN 'Environment variable value not found'
      WHEN asked ->> 'action' = 'edit' AND trim(COALESCE(asked ->> 'value', '')) = '' THEN 'Environment variable values can''t be empty.' END);
  ELSIF asked ->> 'action' = 'delete-values' THEN
    IF NOT COALESCE(jsonb_array_length(asked -> 'values') BETWEEN 1 AND 100, false) THEN
      RETURN json_build_object('problem', CASE WHEN jsonb_array_length(asked -> 'values') > 100 THEN 'At most 100 values can be deleted at once.' ELSE 'Select at least one value to delete.' END);
    END IF;
    SELECT min(variable_refusal(project, v ->> 'environmentId', person)) INTO refusal FROM jsonb_array_elements(asked -> 'values') v;
    RETURN json_build_object('problem', CASE refusal WHEN 'elsewhere' THEN 'Nothing was deleted. A Development environment that belongs to another member is not writable by you.'
      WHEN 'missing' THEN 'Nothing was deleted. A selected value''s environment was not found in this project.' END);
  ELSIF asked ->> 'action' = 'copy-values' THEN
    SELECT * INTO origin FROM environments e WHERE e.id = asked ->> 'sourceEnvironmentId' AND e.project_id = project;
    SELECT * INTO target FROM environments e WHERE e.id = asked ->> 'targetEnvironmentId' AND e.project_id = project;
    names := ARRAY(SELECT DISTINCT n FROM jsonb_array_elements_text(asked -> 'variableIds') n ORDER BY n);
    missing := ARRAY(SELECT n FROM unnest(names) n WHERE NOT EXISTS (SELECT 1 FROM environment_variables v WHERE v.environment_id = origin.id AND v.name = n) ORDER BY n);
    RETURN json_build_object('problem', CASE WHEN cardinality(names) = 0 THEN 'Select at least one value to copy.' WHEN cardinality(names) > 100 THEN 'At most 100 values can be copied at once.'
      WHEN origin.id IS NULL OR origin.archived_at IS NOT NULL THEN 'Nothing was copied. The environment to copy from wasn''t found in this project.'
      WHEN origin.id = target.id THEN 'Nothing was copied. Pick two different environments.'
      WHEN variable_refusal(project, origin.id, person) IS NOT NULL THEN format('Nothing was copied. You don''t have permission to view environment variables in %s.', environment_title(origin))
      WHEN target.id IS NULL OR target.archived_at IS NOT NULL THEN 'Nothing was copied. The environment to copy to wasn''t found in this project. It may be an archived branch.'
      WHEN variable_refusal(project, target.id, person) IS NOT NULL THEN format('Nothing was copied. You don''t have permission to change environment variables in %s.', environment_title(target))
      WHEN cardinality(missing) > 0 THEN format('Nothing was copied. %s %s set in %s.', names_listed(missing), CASE WHEN cardinality(missing) = 1 THEN 'isn''t' ELSE 'aren''t' END, environment_title(origin)) END,
      'variables', (SELECT COALESCE(json_agg(json_build_object('name', v.name, 'sealed', v.sealed_value, 'isSecret', false, 'inRuns', v.available_in_runs, 'inBuilds', v.available_in_builds) ORDER BY v.name), '[]') FROM environment_variables v WHERE v.environment_id = origin.id AND v.name = ANY (names)));
  END IF;
  RETURN json_build_object('problem', NULL);
END
$$;

-- Where to go after a change: the page it was asked from without the panel of a key that has no value left, or nowhere (null).
CREATE FUNCTION page_behind(environment text, referer text, panel_key text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT regexp_replace(p.path, '/key/[^/?]*(/new)?', '') FROM (SELECT regexp_replace(referer, '^https?://[^/]*', '') AS path) p
  WHERE panel_key IS NOT NULL AND p.path LIKE environment_path(environment) || '/environment-variables%'
    AND NOT EXISTS (SELECT 1 FROM environment_variables v JOIN environments e ON e.id = environment AND v.project_id = e.project_id WHERE v.name = panel_key)
$$;

-- Makes a change that was found to be in order. `sealed` holds the new values: of the one edited, or of those copied, in the order of their names.
CREATE FUNCTION change_variables(project text, asked jsonb, sealed jsonb, person text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  target environments;
  changed integer;
BEGIN
  PERFORM set_config('dashboard.person', person, true);
  SELECT * INTO target FROM environments e WHERE e.id = COALESCE(asked ->> 'targetEnvironmentId', asked ->> 'environmentId') AND e.project_id = project;
  CASE asked ->> 'action'
  WHEN 'edit' THEN
    UPDATE environment_variables v SET sealed_value = sealed #>> '{0,ciphertext}', updated_at = now() WHERE v.environment_id = target.id AND v.name = asked ->> 'id';
    DELETE FROM environment_variable_ignores i WHERE i.environment_id = target.id AND i.name = asked ->> 'id' AND i.reason = 'empty';
    RETURN NULL;
  WHEN 'delete' THEN
    DELETE FROM environment_variables v WHERE v.environment_id = target.id AND v.name = asked ->> 'id';
    RETURN CASE WHEN target.branch_name IS NOT NULL THEN format('Removed the %s override on %s', asked ->> 'id', target.branch_name) ELSE format('Deleted %s environment variable', asked ->> 'id') END;
  WHEN 'delete-values' THEN
    DELETE FROM environment_variables v USING jsonb_array_elements(asked -> 'values') a WHERE v.project_id = project AND v.environment_id = a ->> 'environmentId' AND v.name = a ->> 'id';
    GET DIAGNOSTICS changed = ROW_COUNT;
    RETURN CASE WHEN changed = 0 THEN 'Those values were already deleted' ELSE format('Deleted %s environment variable %s', changed, CASE WHEN changed = 1 THEN 'value' ELSE 'values' END) END;
  WHEN 'copy-values' THEN
    INSERT INTO environment_variables AS v (environment_id, name, project_id, sealed_value, is_secret, available_in_runs, available_in_builds)
    SELECT target.id, o.name, project, s.value ->> 'ciphertext', o.is_secret, o.available_in_runs OR target.type = 'DEVELOPMENT', o.available_in_builds AND target.type <> 'DEVELOPMENT' FROM (
      SELECT v.*, row_number() OVER (ORDER BY v.name) AS place FROM environment_variables v WHERE v.environment_id = asked ->> 'sourceEnvironmentId' AND v.name IN (SELECT jsonb_array_elements_text(asked -> 'variableIds'))) o
    JOIN jsonb_array_elements(sealed) WITH ORDINALITY s (value, place) USING (place)
    ON CONFLICT (environment_id, name) DO UPDATE SET sealed_value = excluded.sealed_value, is_secret = v.is_secret OR excluded.is_secret, updated_at = now();
    GET DIAGNOSTICS changed = ROW_COUNT;
    RETURN format('Copied %s %s to %s', changed, CASE WHEN changed = 1 THEN 'value' ELSE 'values' END, CASE WHEN target.branch_name IS NULL AND target.type = 'DEVELOPMENT' THEN 'Dev' ELSE environment_title(target) END);
  END CASE;
END
$$;

-- Saves the variables of the create dialog. `is_secret` is null where the person left the choice alone: a value there is keeps its own.
CREATE FUNCTION add_variables(project text, items jsonb, sealed jsonb, secret boolean, secret_of_new boolean, person text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('dashboard.person', person, true);
  INSERT INTO environment_variables AS v (environment_id, name, project_id, sealed_value, is_secret, available_in_builds)
  SELECT i.value ->> 'environmentId', i.value ->> 'name', project, s.value ->> 'ciphertext', COALESCE(secret, secret_of_new), e.type <> 'DEVELOPMENT'
  FROM jsonb_array_elements(items) WITH ORDINALITY i (value, place) JOIN jsonb_array_elements(sealed) WITH ORDINALITY s (value, place) USING (place) JOIN environments e ON e.id = i.value ->> 'environmentId' AND e.project_id = project
  ON CONFLICT (environment_id, name) DO UPDATE SET sealed_value = excluded.sealed_value, is_secret = COALESCE(secret, v.is_secret), updated_at = now();
  DELETE FROM environment_variable_ignores g USING jsonb_array_elements(items) i WHERE g.environment_id = i ->> 'environmentId' AND g.name = i ->> 'name' AND g.reason IN ('empty', 'missing');
END
$$;

-- Hides reasons of the "Needs attention" page, or shows them again.
CREATE FUNCTION ignore_variable_reasons(project text, asked jsonb, person text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  refusal text;
  changed integer;
BEGIN
  SELECT min(variable_refusal(project, i ->> 'environmentId', person)) INTO refusal FROM jsonb_array_elements(asked -> 'items') i;
  IF refusal = 'missing' THEN RETURN json_build_object('problem', 'Nothing was changed. An environment wasn''t found in this project. It may be an archived branch.'); END IF;
  IF refusal IS NOT NULL THEN RETURN json_build_object('problem', 'You can''t change what''s ignored in Development.'); END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(asked -> 'items') i WHERE NOT EXISTS (SELECT 1 FROM environment_variables v WHERE v.project_id = project AND v.name = i ->> 'variableId')) THEN
    RETURN json_build_object('problem', 'Nothing was changed. A key wasn''t found in this project. It may have been deleted.');
  END IF;
  IF asked ->> 'action' = 'ignore-reasons' THEN
    INSERT INTO environment_variable_ignores (environment_id, name, reason, created_by) SELECT i ->> 'environmentId', i ->> 'variableId', i ->> 'reason', person FROM jsonb_array_elements(asked -> 'items') i ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS changed = ROW_COUNT;
    RETURN json_build_object('said', CASE changed WHEN 0 THEN 'Those reasons were already ignored' WHEN 1 THEN 'Ignored 1 reason' ELSE format('Ignored %s reasons', changed) END);
  END IF;
  DELETE FROM environment_variable_ignores g USING jsonb_array_elements(asked -> 'items') i WHERE g.environment_id = i ->> 'environmentId' AND g.name = i ->> 'variableId' AND g.reason = i ->> 'reason';
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN json_build_object('said', CASE changed WHEN 0 THEN 'Those reasons weren''t ignored' WHEN 1 THEN 'Stopped ignoring 1 reason' ELSE format('Stopped ignoring %s reasons', changed) END);
END
$$;
