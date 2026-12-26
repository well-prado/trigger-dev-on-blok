-- Gives a question the name a model thought of, without the quotes models like to add.
WITH said AS (
  SELECT left(regexp_replace(trim(:title), '^["'']|["'']$', '', 'g'), 200) AS title
), kept AS (
  UPDATE dashboard_questions SET title = said.title FROM said WHERE id = :id AND organization_id = :organizationId AND person_id = :userId
)
SELECT title FROM said
