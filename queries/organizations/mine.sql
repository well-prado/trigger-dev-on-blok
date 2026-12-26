-- The organization that a person names by its id or slug, and what they may do there; no row for who is not a member.
SELECT m.organization_id AS id, m.rights FROM membership(:userId, :organization) m WHERE m.id IS NOT NULL
