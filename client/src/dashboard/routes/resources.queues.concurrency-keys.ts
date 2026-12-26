// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/resources.queues.concurrency-keys.ts.

export type ConcurrencyKeyRow = {
  key: string;
  queued: number;
  running: number;
  /** A per-key override of the queue's perKey for this key, and when it lapses; null when none. */
  override: number | null;
  overrideExpiresAt: number | null;
  oldestWaitMs: number | null;
  started: number;
  peakBacklog: number;
  peakRunning: number;
  meanWaitMs: number;
};

export type ConcurrencyKeysResponse =
  | {
      success: true;
      rows: ConcurrencyKeyRow[];
      total: number;
      page: number;
      perPage: number;
      loadedAt: number;
    }
  | { success: false; error: string };
