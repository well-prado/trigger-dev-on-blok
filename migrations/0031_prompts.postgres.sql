-- The prompts that come with the code of an environment, and every version each had. Labels say which one counts: `latest` and `current`
-- are on the newest from the code (`current` can be moved back), and `override` is on one a person wrote, which wins over all.
CREATE TABLE prompts (
  id text PRIMARY KEY DEFAULT new_id('prompt_'),
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  slug text NOT NULL,
  description text,
  type text NOT NULL DEFAULT 'text',
  file_path text NOT NULL,
  export_name text,
  -- As the code says them now.
  variable_schema jsonb,
  model text,
  config jsonb,
  tags text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (environment_id, slug)
);
CREATE TABLE prompt_versions (
  id text PRIMARY KEY DEFAULT new_id(''),
  prompt_id text NOT NULL REFERENCES prompts (id) ON DELETE CASCADE,
  version integer NOT NULL,
  text text NOT NULL,
  model text,
  config jsonb,
  -- `code` comes from a deploy only.
  source text NOT NULL,
  message text,
  content_hash text NOT NULL,
  labels text[] NOT NULL,
  worker_id text REFERENCES workers (id) ON DELETE SET NULL,
  person_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (prompt_id, version)
);

-- Moves a label to a version, or takes it off when there is none.
CREATE FUNCTION move_prompt_label(prompt text, label text, wanted integer) RETURNS void LANGUAGE sql AS $$
  UPDATE prompt_versions SET labels = array_remove(labels, label) || CASE WHEN version = wanted THEN ARRAY[label] ELSE '{}' END
  WHERE prompt_id = prompt AND (label = ANY (labels) OR version = wanted)
$$;

-- Adds the next version, with the labels it takes from the others.
CREATE FUNCTION add_prompt_version(v prompt_versions) RETURNS integer LANGUAGE plpgsql AS $$
BEGIN
  v.version := (SELECT COALESCE(max(version), 0) + 1 FROM prompt_versions WHERE prompt_id = v.prompt_id);
  UPDATE prompt_versions SET labels = ARRAY(SELECT l FROM unnest(labels) WITH ORDINALITY u (l, place) WHERE l <> ALL (v.labels) ORDER BY place)
  WHERE prompt_id = v.prompt_id AND labels && v.labels;
  INSERT INTO prompt_versions (prompt_id, version, text, model, config, source, message, content_hash, labels, worker_id, person_id)
  VALUES (v.prompt_id, v.version, v.text, v.model, v.config, v.source, v.message, v.content_hash, v.labels, v.worker_id, v.person_id);
  RETURN v.version;
END
$$;

-- What the code of a worker says of its prompts. Its text, model and config make a new version when they are not as before.
CREATE FUNCTION store_prompts(environment text, worker text, list jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  item record;
  prompt text;
  v prompt_versions;
BEGIN
  FOR item IN SELECT * FROM jsonb_to_recordset(list) AS p (id text, description text, "filePath" text, "exportName" text, content text, model text, config jsonb, "variableSchema" jsonb, hash text) ORDER BY id LOOP
    INSERT INTO prompts AS p (environment_id, slug, description, file_path, export_name, variable_schema, model, config)
    VALUES (environment, item.id, item.description, item."filePath", item."exportName", NULLIF(item."variableSchema", 'null'), item.model, NULLIF(item.config, 'null'))
    ON CONFLICT (environment_id, slug) DO UPDATE SET description = excluded.description, file_path = excluded.file_path, export_name = excluded.export_name,
      variable_schema = excluded.variable_schema, model = excluded.model, config = excluded.config, updated_at = now()
    RETURNING id INTO prompt;
    IF (SELECT content_hash FROM prompt_versions WHERE prompt_id = prompt AND source = 'code' ORDER BY version DESC LIMIT 1) IS DISTINCT FROM item.hash THEN
      v := NULL;
      v.prompt_id := prompt; v.text := COALESCE(item.content, ''); v.model := item.model; v.config := NULLIF(item.config, 'null'); v.source := 'code';
      v.content_hash := item.hash; v.labels := '{latest,current}'; v.worker_id := worker;
      PERFORM add_prompt_version(v);
    END IF;
  END LOOP;
END
$$;

CREATE FUNCTION prompt_text_hash(content text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT left(encode(sha256(convert_to(content, 'UTF8')), 'hex'), 16)
$$;

-- The version asked for by number, or else the override, or else the one with the label.
CREATE FUNCTION prompt_version_for(prompt text, wanted integer, label text) RETURNS prompt_versions LANGUAGE sql STABLE AS $$
  SELECT v FROM prompt_versions v WHERE prompt_id = prompt AND CASE WHEN wanted IS NOT NULL THEN version = wanted ELSE labels && ARRAY['override', COALESCE(label, 'current')] END
  ORDER BY 'override' = ANY (labels) DESC, version DESC LIMIT 1
$$;

-- What a person does to the versions of a prompt. Gives `missing` or `problem` when it cannot be, and the number of a version it made.
CREATE FUNCTION change_prompt(environment text, wanted_slug text, what text, options jsonb, person text) RETURNS TABLE (missing text, problem text, version integer) LANGUAGE plpgsql AS $$
#variable_conflict use_column
DECLARE
  prompt CONSTANT text := (SELECT p.id FROM prompts p WHERE p.environment_id = environment AND p.slug = wanted_slug FOR NO KEY UPDATE);
  target prompt_versions;
  v prompt_versions;
BEGIN
  IF prompt IS NULL THEN RETURN QUERY SELECT 'Prompt not found', CAST(NULL AS text), CAST(NULL AS integer); RETURN; END IF;
  IF what = 'override' THEN
    v.prompt_id := prompt; v.text := options ->> 'textContent'; v.model := NULLIF(options ->> 'model', ''); v.source := COALESCE(NULLIF(options ->> 'source', ''), 'api');
    v.message := NULLIF(options ->> 'commitMessage', ''); v.content_hash := prompt_text_hash(v.text); v.labels := '{override}'; v.person_id := person;
    RETURN QUERY SELECT CAST(NULL AS text), CAST(NULL AS text), add_prompt_version(v);
    RETURN;
  ELSIF what = 'change' THEN
    UPDATE prompt_versions o SET text = COALESCE(options ->> 'textContent', o.text), model = COALESCE(options ->> 'model', o.model), message = COALESCE(options ->> 'commitMessage', o.message),
      content_hash = prompt_text_hash(COALESCE(options ->> 'textContent', o.text)) WHERE o.prompt_id = prompt AND 'override' = ANY (o.labels);
    IF NOT FOUND THEN RETURN QUERY SELECT CAST(NULL AS text), 'No active override to update', CAST(NULL AS integer); RETURN; END IF;
  ELSIF what = 'remove' THEN
    PERFORM move_prompt_label(prompt, 'override', NULL);
  ELSE
    SELECT * INTO target FROM prompt_versions o WHERE o.prompt_id = prompt AND o.version = CAST(options ->> 'version' AS integer);
    IF target.id IS NULL THEN RETURN QUERY SELECT format('Version %s not found', options ->> 'version'), CAST(NULL AS text), CAST(NULL AS integer); RETURN; END IF;
    IF (target.source = 'code') <> (what = 'promote') THEN
      RETURN QUERY SELECT CAST(NULL AS text), CASE what WHEN 'promote' THEN 'Only code-sourced versions can be promoted. Use the override API instead.' ELSE 'Code-sourced versions cannot be reactivated as overrides' END, CAST(NULL AS integer);
      RETURN;
    END IF;
    PERFORM move_prompt_label(prompt, CASE what WHEN 'promote' THEN 'current' ELSE 'override' END, target.version);
  END IF;
  RETURN QUERY SELECT CAST(NULL AS text), CAST(NULL AS text), CAST(NULL AS integer);
END
$$;
