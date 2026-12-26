-- Gives an organization another title; no row when it is too short or too long.
UPDATE organizations SET title = btrim(:title) WHERE id = :organizationId AND length(btrim(:title)) BETWEEN 3 AND 50 RETURNING id, title, slug
