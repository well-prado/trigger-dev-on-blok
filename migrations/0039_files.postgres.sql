-- The files of a server without an object store: payloads, outputs and the memory of chats. They last as long as the runs and
-- the chats they belong to, which are never deleted.
CREATE TABLE files (
  key text PRIMARY KEY,
  content_type text NOT NULL,
  body bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
