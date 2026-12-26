-- Notes the name of a person who has not said it yet.
WITH said AS (
  INSERT INTO dashboard_people (user_id, name, welcomed_at) VALUES (:userId, btrim(:name), now())
  ON CONFLICT (user_id) DO UPDATE SET name = excluded.name, welcomed_at = excluded.welcomed_at, updated_at = now() WHERE dashboard_people.welcomed_at IS NULL
  RETURNING user_id
)
SELECT EXISTS (SELECT 1 FROM said) AS updated
