-- An organization with its first member; no row when the person already has `most` of them, which only the API counts.
WITH o AS (
  INSERT INTO organizations (id, slug, title, company_url, company_size)
  SELECT :id, :slug, :title, :companyUrl, :companySize
  WHERE CAST(:most AS integer) IS NULL OR (
    SELECT count(*) FROM organization_members m
    JOIN organizations mine ON mine.id = m.organization_id AND mine.deleted_at IS NULL
    WHERE m.user_id = :userId
  ) < :most
  RETURNING *
), member AS (
  INSERT INTO organization_members (id, organization_id, user_id, role)
  SELECT :memberId, o.id, :userId, 'ADMIN' FROM o
)
SELECT o.id, o.title, o.slug, iso(o.created_at) AS "createdAt" FROM o
