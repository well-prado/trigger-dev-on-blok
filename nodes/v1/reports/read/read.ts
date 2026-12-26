// A report on an environment, as apps/webapp/app/routes/api.v1.reports.$key.ts and ReportPresenter.server.ts of the original
// give it: the same questions in TRQL, the same rules on their answers and the same words.
import { fail, type Context } from "../../clickhouse/lib/clickhouse.ts";
import { ask, type Environment } from "../../trql/lib/ask.ts";
import { interpret } from "../lib/health/health.ts";
import { HEALTH_THRESHOLDS } from "../lib/health/health-core.ts";
import { BASELINE_PERIOD, loadHealthInput } from "../lib/health/health-data.ts";
import { renderReportAnsi, renderReportMarkdown } from "../lib/renderMarkdown.ts";
import type { ReportViewModel } from "../lib/report-view-model.ts";

type Asking = Context & { now: number };
type Input = { environment: Environment; waiting: number; period?: string | null; format?: string | null };

const HOUR_MS = 3_600_000;
const UNITS: Record<string, number> = { m: HOUR_MS / 60, h: HOUR_MS, d: 24 * HOUR_MS, w: 168 * HOUR_MS };
const PERIOD = /^[1-9]\d*[mhdw]$/;
const LONGEST_MS = 90 * 24 * HOUR_MS;
const FORMATS = {
  markdown: { type: "text/markdown; charset=utf-8", write: renderReportMarkdown },
  json: { type: "application/json; charset=utf-8", write: (report: ReportViewModel) => JSON.stringify(report) },
  ansi: { type: "text/plain; charset=utf-8", write: renderReportAnsi },
};

/** What is wrong with the query string, in the words of its schema in the original. */
function wrong(period: string, format: string): object | undefined {
  if (!PERIOD.test(period)) {
    const message = "period must be a shorthand like '30m', '1h' or '7d' — minutes (m), hours (h), days (d) or weeks (w); seconds are not supported";
    return { origin: "string", code: "invalid_format", format: "regex", pattern: String(PERIOD), path: ["period"], message };
  }
  if (Number(period.slice(0, -1)) * UNITS[period.slice(-1)]! > LONGEST_MS) return { code: "custom", path: ["period"], message: "period is too large (max 90d)" };
  const values = Object.keys(FORMATS);
  if (!Object.hasOwn(FORMATS, format)) return { code: "invalid_value", values, path: ["format"], message: `Invalid option: expected one of ${values.map((name) => `"${name}"`).join("|")}` };
  return undefined;
}

/** Keeps the last answers of a question for a while. Those who ask at once wait for the same one, and a failure is not kept. */
function remembering<T>(forMs: number, most = 500) {
  const kept = new Map<string, { until: number; value: Promise<T> }>();
  return (key: string, find: () => Promise<T>): Promise<T> => {
    const now = Date.now();
    const known = kept.get(key);
    if (known && now < known.until) return known.value;
    for (const [old, { until }] of kept) if (until <= now || kept.size >= most) kept.delete(old);
    const value = find();
    kept.set(key, { until: now + forMs, value });
    value.catch(() => kept.get(key)?.value === value && kept.delete(key));
    return value;
  };
}
/** Never longer than what is told of it as fresh. */
const reports = remembering<ReportViewModel>(HEALTH_THRESHOLDS.liveness.freshMs);
const baselines = remembering<Awaited<ReturnType<typeof ask>>>(5 * 60_000);

async function report({ environment, waiting }: Input, period: string, ctx: Asking) {
  const about = await loadHealthInput(environment, period, new Date(ctx.now), {
    runQuery: async (_, query, asked) => {
      const find = () => ask({ query, environment, period: asked }, ctx);
      const { rows, range } = await (asked === BASELINE_PERIOD ? baselines(`${environment.id} ${query}`, find) : find());
      return { rows, timeRange: range };
    },
    lengthOfEnvQueue: async () => waiting,
  });
  return interpret(about);
}

export default async function execute(input: Input, ctx: Asking) {
  const period = input.period ?? "1h";
  const format = input.format ?? "markdown";
  const problem = wrong(period, format);
  if (problem) return { status: 400, type: "application/json; charset=utf-8", text: JSON.stringify({ error: "Query Error", details: [problem] }) };
  const found = await reports(`${input.environment.id} ${period}`, () => report(input, period, ctx)).catch((err: Error & { code?: string }) => {
    throw err.code === "trql_invalid" ? fail("provider_rejected", err.message) : err;
  });
  const { type, write } = FORMATS[format as keyof typeof FORMATS];
  return { status: 200, type, text: write(found) };
}
