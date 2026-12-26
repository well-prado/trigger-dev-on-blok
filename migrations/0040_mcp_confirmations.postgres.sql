-- What an agent asked to change and waits for its person to approve on /mcp/confirm/:id. An approval is for one call, with the
-- same arguments and the same token, and ends ten minutes after it was asked for.
CREATE TABLE mcp_confirmations (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  -- The token that asked, the tool, its arguments and what they are about, as a hash: a call that differs in any asks anew.
  asked_hash text NOT NULL,
  tool text NOT NULL,
  target text NOT NULL,
  preview text NOT NULL,
  -- Too long to be shown whole, so nobody may approve it.
  is_cut boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  approved_at timestamptz,
  denied_at timestamptz,
  used_at timestamptz,
  CHECK (approved_at IS NULL OR denied_at IS NULL),
  CHECK (approved_at IS NULL OR NOT is_cut),
  CHECK (used_at IS NULL OR approved_at IS NOT NULL)
);
CREATE INDEX mcp_confirmations_asked ON mcp_confirmations (user_id, asked_hash);

-- Uses the approval of a call, or says that it was denied, or keeps the question: APPROVED, DENIED or PENDING.
-- Two calls at once take turns, so one approval lets one of them through.
CREATE FUNCTION ask_mcp_confirmation(p_id text, p_user text, p_hash text, p_tool text, p_target text, p_preview text, p_cut boolean)
RETURNS TABLE (id text, state text) LANGUAGE plpgsql AS $$
DECLARE
  mine mcp_confirmations;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('mcp-confirmation:' || p_user || ':' || p_hash, 0));
  SELECT * INTO mine FROM mcp_confirmations c
    WHERE c.user_id = p_user AND c.asked_hash = p_hash AND c.used_at IS NULL AND c.expires_at > now()
    ORDER BY c.created_at DESC LIMIT 1 FOR UPDATE;
  IF mine.approved_at IS NOT NULL THEN
    UPDATE mcp_confirmations c SET used_at = now() WHERE c.id = mine.id;
    RETURN QUERY SELECT mine.id, 'APPROVED';
  ELSIF mine.denied_at IS NOT NULL THEN
    RETURN QUERY SELECT mine.id, 'DENIED';
  ELSIF mine.id IS NOT NULL THEN
    RETURN QUERY SELECT mine.id, 'PENDING';
  ELSE
    DELETE FROM mcp_confirmations c WHERE c.user_id = p_user AND c.expires_at < now() - interval '1 day';
    INSERT INTO mcp_confirmations (id, user_id, asked_hash, tool, target, preview, is_cut) VALUES (p_id, p_user, p_hash, p_tool, p_target, p_preview, p_cut);
    RETURN QUERY SELECT p_id, 'PENDING';
  END IF;
END $$;

-- What a person says to a question of theirs: true when it stands. A denial is told to the agent for a minute, and then it may ask again.
CREATE FUNCTION answer_mcp_confirmation(p_id text, p_user text, p_approve boolean) RETURNS boolean LANGUAGE sql AS $$
  UPDATE mcp_confirmations SET
    approved_at = CASE WHEN p_approve THEN COALESCE(approved_at, now()) END,
    denied_at = CASE WHEN NOT p_approve THEN now() END,
    expires_at = CASE WHEN p_approve THEN expires_at ELSE now() + interval '1 minute' END
  WHERE id = p_id AND user_id = p_user AND expires_at > now() AND denied_at IS NULL AND used_at IS NULL
    AND (p_approve AND NOT is_cut OR NOT p_approve AND approved_at IS NULL)
  RETURNING true
$$;
