-- What the lists read a page from, in its order, whatever there is behind it.
CREATE INDEX batches_page ON batches (environment_id, created_at DESC, id DESC);
CREATE INDEX sessions_newest ON sessions (environment_id, id COLLATE "C" DESC);
-- The runs that have not ended, which pages count and list, among all those that did.
CREATE INDEX runs_open ON runs (environment_id, created_at DESC, id DESC) WHERE finished_at IS NULL;
