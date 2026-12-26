// Reads what was measured of the queues of an environment. The questions are those of the original's
// internal-packages/clickhouse/src/queueMetrics.ts.
import { call, type Context as Store } from "../../clickhouse/lib/clickhouse.ts";

export type Environment = { id: string; projectId: string; organizationId: string };
export type Context = Store & { now: number };

const SETTINGS = { default_format: "JSONEachRow", output_format_json_quote_64bit_integers: 0, use_query_cache: 1, query_cache_ttl: 30, readonly: 1 };
export const OF_ENVIRONMENT = "organization_id = {organizationId: String} AND project_id = {projectId: String} AND environment_id = {environmentId: String}";
export const seconds = (ms: number) => Math.floor(ms / 1000);

/** The rows of the answer, or null when there is none: a page shows its queues whether or not they were measured. */
export async function ask(ctx: Context, environment: Environment, sql: string, params: Record<string, unknown>): Promise<Record<string, any>[] | null> {
  const of = { organizationId: environment.organizationId, projectId: environment.projectId, environmentId: environment.id };
  try {
    const { text } = await call(ctx, { sql, params: { ...of, ...params }, settings: SETTINGS, timeoutMs: 10_000 });
    return text.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return null;
  }
}
