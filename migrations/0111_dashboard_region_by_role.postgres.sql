-- The default region is a setting of the project: a developer may not change it, on the page or in the API.
CREATE OR REPLACE FUNCTION choose_region(person text, ref text, wanted text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  g worker_groups;
  mine text;
BEGIN
  SELECT m.rights INTO mine FROM projects p JOIN organizations o ON o.id = p.organization_id AND o.deleted_at IS NULL
  JOIN organization_members m ON m.organization_id = o.id AND m.user_id = person WHERE p.external_ref = ref AND p.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN json_build_object('status', 404, 'body', json_build_object('error', 'Project not found')); END IF;
  IF mine = 'developer' THEN
    RETURN json_build_object('status', 403, 'body', json_build_object('error', 'Unauthorized. Missing permission: manage:project', 'code', 'unauthorized', 'param', 'access_token', 'type', 'authorization'));
  END IF;
  SELECT * INTO g FROM worker_groups WHERE name = wanted AND NOT hidden;
  IF g.id IS NULL THEN
    RETURN json_build_object('status', 400, 'body', json_build_object('error', format('Region ''%s'' not found', wanted),
      'availableRegions', COALESCE((SELECT json_agg(name ORDER BY name) FROM worker_groups WHERE NOT hidden), '[]')));
  END IF;
  UPDATE projects SET default_group_id = g.id WHERE external_ref = ref;
  RETURN json_build_object('status', 200, 'body', json_build_object('id', g.id, 'name', g.name));
END
$$;
