-- What the tools that read show of the conditions of a webhook: a header may hold a secret, so its value stays hidden.
CREATE FUNCTION match_shown(asked json) RETURNS json LANGUAGE sql IMMUTABLE AS $$
  SELECT json_object_agg(key, CASE WHEN key ~ '^(event|webhook)(\.|$)' THEN value ELSE '"[hidden]"' END) FROM json_each(asked)
$$;

-- A condition that names a header loses each text and number it compares with, but not the names in brackets.
CREATE FUNCTION filter_shown(asked text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN asked ~* 'header' THEN regexp_replace(regexp_replace(asked, '(^|[^\[])("(?:[^"\\]|\\.)*"|''(?:[^''\\]|\\.)*'')', '\1"[hidden]"', 'g'), '([=<>]\s*)-?\d[\d.]*', '\1"[hidden]"', 'g') ELSE asked END
$$;
