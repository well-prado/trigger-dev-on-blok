// The original's getQueueRankingNames, all of them at once: the database that holds the queues makes the page.
import { ask, OF_ENVIRONMENT, seconds, type Context, type Environment } from "../measures/measures.ts";

const MOST = 5000;
const MINUTE = 60_000;

export default async function execute({ environment, sort }: { environment: Environment; sort?: string | null }, ctx: Context) {
  // From a whole minute, so asking again finds the answer of a moment ago.
  const start = seconds(Math.floor((ctx.now - 15 * MINUTE) / MINUTE) * MINUTE);
  const rows = await ask(
    ctx,
    environment,
    `SELECT queue_name FROM trigger_dev.queue_metrics_5m_v1 WHERE ${OF_ENVIRONMENT} AND bucket_start >= {start: DateTime} AND queue_name != '__overflow__'
    GROUP BY queue_name ORDER BY if({byQueued: UInt8} = 1, max(max_queued), max(max_queued) + max(max_running)) DESC, queue_name LIMIT ${MOST + 1}`,
    { start, byQueued: sort === "queued" ? 1 : 0 },
  );
  return { names: rows && rows.length <= MOST ? rows.map((row) => row.queue_name) : null };
}
