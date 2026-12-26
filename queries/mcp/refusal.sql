-- Why the organization of a project, or one by its slug or id, keeps this agent out; null when it does not, or is none of the person's.
SELECT (SELECT mcp_refusal(o.id, :caller) FROM organizations o JOIN organization_members m ON m.organization_id = o.id AND m.user_id = :userId
  WHERE o.slug = CAST(:organization AS text) OR o.id = :organization OR o.id = (SELECT p.organization_id FROM projects p WHERE p.external_ref = CAST(:projectRef AS text)) LIMIT 1) AS refusal
