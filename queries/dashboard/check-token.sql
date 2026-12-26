-- What is wrong with a new personal access token.
SELECT CASE WHEN length(btrim(COALESCE(:name, ''))) NOT BETWEEN 2 AND 50 THEN json_build_object('message', 'Invalid name', 'fields', json_build_object('tokenName', 'A name between 2 and 50 characters is required'))
  WHEN read_date(:expiresAt) IS NULL OR read_date(:expiresAt) <= now() OR read_date(:expiresAt) > date_trunc('day', now(), 'UTC') + interval '366 days'
    THEN json_build_object('message', 'Invalid date', 'fields', json_build_object('expiresAt', 'Choose a date from today to 1 year from now')) END AS problem
