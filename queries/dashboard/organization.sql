-- The organization of the address, when the person is a member of it.
SELECT o.id, m.id AS "memberId", m.role, is_locked_out(:userId) AS "isLockedOut" FROM organizations o JOIN organization_members m ON m.organization_id = o.id AND m.user_id = :userId
WHERE o.slug = :organization AND o.deleted_at IS NULL
