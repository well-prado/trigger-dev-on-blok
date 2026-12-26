-- The page of the concurrency of each environment of a project. The original sells more of it in its cloud; here the owners
-- and admins of the organization set it.
CREATE FUNCTION environment_limits(environment text, person text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('canAddConcurrency', false, 'extraConcurrency', 0, 'extraAllocatedConcurrency', 0, 'extraUnallocatedConcurrency', 0, 'maxQuota', 0, 'concurrencyPricing', json_build_object('stepSize', 1, 'centsPerStep', 0),
    'canManageBilling', EXISTS (SELECT 1 FROM organization_members m WHERE m.organization_id = here.organization_id AND m.user_id = person AND m.rights <> 'developer'),
    'environments', (SELECT json_agg(json_build_object('id', e.id, 'type', e.type, 'isBranchableEnvironment', e.type IN ('PREVIEW', 'DEVELOPMENT') AND e.parent_id IS NULL, 'branchName', e.branch_name, 'parentEnvironmentId', e.parent_id,
        'maximumConcurrencyLimit', e.max_concurrency, 'planConcurrencyLimit', e.max_concurrency) ORDER BY array_position('{PRODUCTION,STAGING,PREVIEW,DEVELOPMENT}'::text[], e.type), e.branch_name NULLS FIRST)
      FROM environments e WHERE e.project_id = here.project_id AND e.archived_at IS NULL AND (e.type <> 'DEVELOPMENT' OR EXISTS (SELECT 1 FROM organization_members o WHERE o.id = e.member_id AND o.user_id = person))))
  FROM environments here WHERE here.id = environment
$$;

-- Sets how many runs an environment of the same project executes at once, up to `most` when the server has one. What is
-- executing goes on; the next runs keep to it. Says why not, or null.
CREATE FUNCTION set_environment_limit(environment text, person text, target text, amount integer, most integer) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM environments e JOIN organization_members m ON m.organization_id = e.organization_id WHERE e.id = environment AND m.user_id = person AND m.rights <> 'developer') THEN
    RETURN 'Only an owner or an admin can change concurrency limits';
  ELSIF most IS NOT NULL AND amount > most THEN RETURN format('This server allows up to %s in an environment', most);
  END IF;
  UPDATE environments e SET max_concurrency = amount FROM environments here
  WHERE here.id = environment AND e.id = target AND e.project_id = here.project_id AND e.archived_at IS NULL
    AND (e.type <> 'DEVELOPMENT' OR EXISTS (SELECT 1 FROM organization_members o WHERE o.id = e.member_id AND o.user_id = person));
  RETURN CASE WHEN NOT FOUND THEN 'Environment not found' END;
END
$$;
