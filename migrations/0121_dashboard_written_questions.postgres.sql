-- The name a model gives a question of the query page, for its history.
ALTER TABLE dashboard_questions ADD COLUMN title text;

CREATE OR REPLACE FUNCTION question_history(organization text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT COALESCE(json_agg(json_build_object('id', id, 'query', query, 'scope', scope, 'createdAt', iso(created_at), 'userName', (SELECT name FROM dashboard_people WHERE user_id = person_id), 'title', title,
    'filterPeriod', period, 'filterFrom', iso(since), 'filterTo', iso(until)) ORDER BY created_at DESC), '[]')
  FROM (SELECT * FROM dashboard_questions WHERE organization_id = organization ORDER BY created_at DESC LIMIT 20) q
$$;
