-- The integrations of a project: this server has no GitHub App and no Vercel, so only how the project is built.
SELECT json_build_object('githubAppConfigured', false, 'githubAppEnabled', false, 'vercelIntegrationEnabled', false, 'integrationsNeedCard', false,
  'buildSettings', p.build_settings, 'canManageBuildSettings', m.rights <> 'developer') AS page
FROM environments e JOIN projects p ON p.id = e.project_id JOIN organization_members m ON m.organization_id = p.organization_id AND m.user_id = :userId
WHERE e.id = :environmentId
