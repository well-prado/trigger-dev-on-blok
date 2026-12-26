// The original's getConcurrencyKeyRanking.
import { ask, OF_ENVIRONMENT, seconds, type Context, type Environment } from "../measures/measures.ts";

type Input = { environment: Environment; queue: string; from: number; to: number; search?: string | null; page: number };

const PER_PAGE = 25;
const MINUTE = 60_000;
const SQL = `SELECT *, count() OVER () AS total FROM (
    SELECT concurrency_key AS key, deltaSumTimestampMerge(started_delta) AS started, max(max_queued) AS peakBacklog, max(max_running) AS peakRunning,
      if(sum(wait_ms_count) > 0, round(sum(wait_ms_sum) / sum(wait_ms_count)), 0) AS meanWaitMs
    FROM trigger_dev.queue_metrics_ck_v1 WHERE ${OF_ENVIRONMENT} AND queue_name = {queue: String} AND bucket_start >= {start: DateTime} AND bucket_start < {end: DateTime}
      AND ({search: String} = '' OR positionCaseInsensitive(concurrency_key, {search: String}) > 0)
    GROUP BY concurrency_key ORDER BY peakBacklog DESC, key
  ) LIMIT ${PER_PAGE} OFFSET {skip: UInt32}`;

export default async function execute({ environment, queue, from, to, search, page }: Input, ctx: Context) {
  // On whole minutes, so asking again finds the answer of a moment ago.
  const params = { queue, start: seconds(Math.floor(from / MINUTE) * MINUTE), end: seconds(Math.ceil(to / MINUTE) * MINUTE), search: search?.trim() ?? "", skip: (page - 1) * PER_PAGE };
  const rows = await ask(ctx, environment, SQL, params);
  return { keys: rows && rows.map(({ total, ...key }) => key), total: rows?.[0]?.total ?? 0 };
}
