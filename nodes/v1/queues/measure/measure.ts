// The numbers of one queue over a time that ends now, as apps/webapp/app/routes/api.v1.queues.$queueParam.metrics.ts of the
// original gives them.
import { call, fail, Refused, type Context } from "../../clickhouse/lib/clickhouse.ts";

type Input = { environment: { id: string; projectId: string; organizationId: string }; queue: string; period: string };

const UNIT_MS: Record<string, number> = { s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5 };
const LONGEST_MS = 7 * UNIT_MS.d!;
const POINTS = 12;
const SETTINGS = { default_format: "JSONEachRow", output_format_json_quote_64bit_integers: 0, use_query_cache: 1, query_cache_ttl: 30, readonly: 1 };
const WHERE = `FROM trigger_dev.queue_metrics_v1
  WHERE organization_id = {organizationId: String} AND project_id = {projectId: String} AND environment_id = {environmentId: String}
    AND queue_name = {queue: String} AND bucket_start >= {start: DateTime} AND bucket_start < {end: DateTime}`;
const SUMMARY = `SELECT count() AS seen, round(quantilesMerge(0.5, 0.9, 0.95, 0.99)(wait_quantiles)[1]) AS p50, round(quantilesMerge(0.5, 0.9, 0.95, 0.99)(wait_quantiles)[3]) AS p95,
    max(max_queued) AS peak, deltaSumTimestampMerge(started_delta) AS started, sum(throttled_count) AS throttled ${WHERE}`;
const DEPTHS = `SELECT toUnixTimestamp(toStartOfInterval(bucket_start, toIntervalSecond({seconds: UInt32}))) AS bucket, max(max_queued) AS depth ${WHERE} GROUP BY bucket ORDER BY bucket`;

const known = (value: unknown) => (typeof value === "number" ? value : null);

export default async function execute({ environment, queue, period }: Input, ctx: Context & { now: number }) {
  const windowMs = Number(period.slice(0, -1)) * (UNIT_MS[period.slice(-1)] ?? NaN);
  if (!(windowMs > 0 && windowMs <= LONGEST_MS)) throw fail("invalid_input", "period is too large (max 7d)");
  const seconds = Math.max(60, Math.round(windowMs / 1000 / POINTS));
  const step = seconds * 1000;
  // Both ends are on the grid of the buckets, so asking again finds the answer of a moment ago.
  const end = Math.ceil(ctx.now / step) * step;
  const start = end - windowMs;
  const first = Math.floor(start / step) * step;
  const params = { organizationId: environment.organizationId, projectId: environment.projectId, environmentId: environment.id, queue, start: Math.floor(start / 1000), end: Math.floor(end / 1000), seconds };
  const rows = async (sql: string) => (await call(ctx, { sql, params, settings: SETTINGS, timeoutMs: 15_000 })).text.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const [[sum], depths] = await Promise.all([rows(SUMMARY), rows(DEPTHS)]).catch((err) => {
    throw err instanceof Refused ? fail("provider_rejected", "Queue metrics are unavailable right now.") : err;
  });
  const depthAt = new Map(depths.map(({ bucket, depth }) => [Math.round((bucket * 1000 - first) / step), Number(depth)]));
  // Nothing said means nothing changed.
  let depth = 0;
  const depthTrend = Array.from({ length: Math.round((end - first) / step) }, (_, i) => (depth = depthAt.get(i) ?? depth));
  return {
    queue,
    period,
    from: new Date(start).toISOString(),
    to: new Date(end).toISOString(),
    waitMs: sum.seen ? { p50: known(sum.p50), p95: known(sum.p95) } : { p50: null, p95: null },
    peakQueued: sum.peak,
    startedCount: sum.started,
    startedPerMin: Number((sum.started / (windowMs / 60_000)).toFixed(2)),
    throttledCount: sum.throttled,
    bucketIntervalMs: step,
    depthTrend,
  };
}
