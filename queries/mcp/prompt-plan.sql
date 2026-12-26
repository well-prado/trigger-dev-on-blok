-- What a change to a prompt does, in the words its person approves, or why it cannot be done. Always one row.
WITH asked AS (SELECT CAST(:action AS text) AS action, CAST(:version AS integer) AS version),
p AS (SELECT * FROM prompts WHERE environment_id = :environmentId AND slug = :slug),
v AS (SELECT v.* FROM prompt_versions v JOIN p ON p.id = v.prompt_id CROSS JOIN asked WHERE v.version = asked.version),
now AS (SELECT max(o.version) FILTER (WHERE 'current' = ANY (o.labels)) AS current, max(o.version) FILTER (WHERE 'override' = ANY (o.labels)) AS override FROM prompt_versions o JOIN p ON p.id = o.prompt_id)
SELECT CASE WHEN p.id IS NULL THEN 'Prompt not found. Use list_prompts to see the prompts in this environment'
    WHEN a.action IN ('promote', 'reactivate') AND v.id IS NULL THEN format('Version %s was not found. Use get_prompt_versions to list its versions', a.version)
    WHEN a.action = 'promote' AND v.source <> 'code' THEN 'Only code-sourced versions can be promoted. Use the override tools instead'
    WHEN a.action = 'reactivate' AND v.source = 'code' THEN 'Code-sourced versions cannot be reactivated as overrides'
    WHEN a.action IN ('change', 'remove') AND now.override IS NULL THEN 'This prompt has no active override' END AS problem,
  concat_ws(E'\n', format('Prompt %s: its current version is %s and its override %s.', to_json(p.slug), COALESCE('v' || now.current, 'none'), COALESCE('v' || now.override, 'none')),
    CASE a.action WHEN 'promote' THEN format('Version %s becomes the current one.', a.version) WHEN 'override' THEN 'A new override takes precedence over the current version from now on.' WHEN 'change' THEN 'The active override is changed in place.'
      WHEN 'remove' THEN 'The override goes away, and the current version of the code answers again.' ELSE format('Version %s becomes the override, which takes precedence over the current version.', a.version) END) AS note
FROM asked a LEFT JOIN p ON true LEFT JOIN v ON true LEFT JOIN now ON true
