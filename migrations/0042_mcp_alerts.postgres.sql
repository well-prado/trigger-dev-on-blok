-- What the MCP server tells a person of an alert before they approve a change to it.

-- The end somebody gives an alert: 'infinity' for none, and null when it is not said or no time at all.
CREATE FUNCTION said_expiry(said text) RETURNS timestamptz LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF said = 'none' THEN RETURN 'infinity'; END IF;
  RETURN CASE WHEN said ~ '^\d{4}-' THEN CAST(said AS timestamptz) END;
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN NULL;
END $$;

CREATE FUNCTION expiry_shown(at timestamptz) RETURNS text LANGUAGE sql STABLE AS $$ SELECT CASE WHEN at = 'infinity' THEN 'never' ELSE COALESCE(iso(at), 'never') END $$;

-- Who an alert tells. The mark at the end changes when a channel leads elsewhere, so an approval does not outlive that.
CREATE FUNCTION notifiers_shown(notifiers json) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT COALESCE(string_agg(CASE WHEN c.id IS NULL THEN 'a deleted channel (' || to_json(n ->> 'channelId') || ')'
    ELSE format('%s (%s, %s %s, ref %s)', to_json(c.name), c.id, c.kind,
      CASE c.kind WHEN 'webhook' THEN COALESCE(substring(c.address FROM '^[a-z]+://(?:[^/@]*@)?([^/?#]+)'), 'unknown host') WHEN 'email' THEN c.address ELSE COALESCE(c.slack_channel_name, c.address) END,
      substr(encode(sha256(convert_to(concat_ws(' ', c.kind, c.address, c.slack_integration_id, c.enabled, c.environment_types), 'UTF8')), 'hex'), 1, 10)) END, ', ' ORDER BY place), 'nobody')
  FROM json_array_elements(notifiers) WITH ORDINALITY all_notifiers (n, place) LEFT JOIN alert_channels c ON c.id = n ->> 'channelId'
$$;

-- What an alert that was drafted will watch.
CREATE FUNCTION draft_shown(drafted json) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT format('%s: capability %s, params %s, condition %s%s, notifiers %s, expiry %s', to_json(drafted ->> 'shownName'), drafted ->> 'capabilityKey', CAST(drafted -> 'params' AS jsonb) - 'environmentId', drafted -> 'condition',
    COALESCE(', query ' || to_json(drafted ->> 'query'), ''), notifiers_shown(drafted -> 'notifiers'), COALESCE(drafted ->> 'expiresAt', 'never'))
$$;
