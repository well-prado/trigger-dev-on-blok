// The numbers and small charts of the queues of a page, as the original's QueueMetricsPresenter gives them.
import { ask, OF_ENVIRONMENT, seconds, type Context, type Environment } from "../measures/measures.ts";

type Input = { environment: Environment; queues: string[]; from: number; to: number };

const POINTS = 48;
const WHERE = `FROM trigger_dev.queue_metrics_v1 WHERE ${OF_ENVIRONMENT} AND queue_name IN {queues: Array(String)} AND bucket_start >= {start: DateTime} AND bucket_start < {end: DateTime}`;
const SUMMARY = `SELECT queue_name, round(quantilesMerge(0.5, 0.9, 0.95, 0.99)(wait_quantiles)[1]) AS p50, round(quantilesMerge(0.5, 0.9, 0.95, 0.99)(wait_quantiles)[3]) AS p95,
    max(max_queued) AS peak, sum(throttled_count) AS throttled ${WHERE} GROUP BY queue_name`;
const DEPTHS = `SELECT queue_name, toUnixTimestamp(toStartOfInterval(bucket_start, toIntervalSecond({width: UInt32}))) AS bucket, max(max_queued) AS depth, sum(throttled_count) AS throttled
  ${WHERE} GROUP BY queue_name, bucket ORDER BY bucket`;

const known = (value: unknown) => (typeof value === "number" ? value : null);

export default async function execute({ environment, queues, from, to }: Input, ctx: Context) {
  if (queues.length === 0) return { metrics: null };
  const width = Math.max(60, Math.round(Math.max(60, Math.round((to - from) / 1000)) / POINTS));
  const step = width * 1000;
  // Both ends are on the grid of the buckets, so asking again finds the answer of a moment ago.
  const start = Math.floor(from / step) * step;
  const end = Math.ceil(to / step) * step;
  const params = { queues, start: seconds(start), end: seconds(end), width };
  const [summaries, depths] = await Promise.all([ask(ctx, environment, SUMMARY, params), ask(ctx, environment, DEPTHS, params)]);
  const buckets = Array.from({ length: Math.max(1, Math.round((end - start) / step)) }, (_, i) => seconds(start + i * step));
  const at = new Map((depths ?? []).map((row) => [`${row.queue_name} ${row.bucket}`, row]));
  const drawn = (queue: string) => {
    const rows = buckets.map((bucket) => at.get(`${queue} ${bucket}`));
    // Nothing said means the depth is what it was; a limit held it only where that was said.
    let depth = 0;
    return { depthSparkline: rows.map((row) => (depth = row?.depth ?? depth)), throttledSparkline: rows.map((row) => row?.throttled ?? 0) };
  };
  const byQueue = Object.fromEntries(
    (depths && summaries ? summaries : []).map((row) => [
      row.queue_name,
      { p50WaitMs: known(row.p50), p95WaitMs: known(row.p95), peakQueued: row.peak, throttledTotal: row.throttled, ...drawn(row.queue_name) },
    ]),
  );
  return { metrics: { bucketStartMs: start, bucketIntervalMs: step, byQueue } };
}
