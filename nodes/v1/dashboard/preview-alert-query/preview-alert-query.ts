import type { Context } from "../../clickhouse/lib/clickhouse.ts";
import type { QueryRowRunner } from "../../monitoring-alerts/lib/evaluator.ts";
import { ask } from "../../trql/lib/ask.ts";
import type { Environment } from "../alert-lib/kept.ts";
import { previewQueryAlert, PreviewQuerySchema } from "../alert-lib/preview-query.ts";

type Input = { asked: unknown; environment: Environment };

export default async function execute({ asked, environment }: Input, ctx: Context & { now: number }) {
  const read = PreviewQuerySchema.safeParse(asked);
  if (!read.success) return { status: 400, answer: JSON.stringify({ error: "Invalid request", issues: read.error.issues }) };
  const runner: QueryRowRunner = async (query, _, range, more = {}) =>
    (await ask({ query, environment, from: range.from, to: range.to, alert: { fullRetention: more.fullRetention, windows: more.windowConditions } }, ctx)).rows;
  const { organizationId, projectId, id: environmentId } = environment;
  try {
    return { status: 200, answer: JSON.stringify(await previewQueryAlert(read.data, { organizationId, projectId, environmentId }, { runner, now: () => new Date(ctx.now) })) };
  } catch (err) {
    if ((err as { code?: string }).code !== "trql_invalid") throw err;
    return { status: 200, answer: JSON.stringify({ ok: false, reason: (err as Error).message }) };
  }
}
