import type { Context } from "../../clickhouse/lib/clickhouse.ts";
import { ask, type Environment } from "../../trql/lib/ask.ts";
import { dated, type Alert, type Kept } from "../lib/alert.ts";
import { createEvaluateBinding } from "../lib/binding.ts";
import type { QueryRowRunner } from "../lib/evaluator.ts";
import type { GroupMember } from "../lib/group.ts";
import { evaluateAlert } from "../lib/step.ts";

type Input = { alert: Kept<Alert>; environment: Environment; members: Kept<GroupMember>[]; mostSeconds?: string | null };
type Ctx = Context & { now: number; sql: (text: string, params: unknown[]) => Promise<{ rows: { key: string }[] }> };

const SEEN = "SELECT source_event_id AS key FROM monitoring_alert_seen WHERE alert_id = $1 AND expires_at > now() AND source_event_id IN (SELECT json_array_elements_text(CAST($2 AS json)))";

export default async function execute({ alert, environment, members, mostSeconds }: Input, ctx: Ctx) {
  const now = () => new Date(ctx.now);
  const runner: QueryRowRunner = async (query, _, range, more = {}) =>
    (await ask({ query, environment, from: range.from, to: range.to, alert: { fullRetention: more.fullRetention, windows: more.windowConditions } }, ctx)).rows;
  const outcome = await evaluateAlert(dated<Alert>(alert), {
    evaluateBinding: createEvaluateBinding({ runner, now, members: members.map((one) => dated<GroupMember>(one)) }),
    seen: async (keys) => new Set(keys.length === 0 ? [] : (await ctx.sql(SEEN, [alert.id, JSON.stringify(keys)])).rows.map(({ key }) => key)),
    now,
    cadenceCapSec: Number(mostSeconds) || 60,
  });
  return { outcome: JSON.parse(JSON.stringify(outcome)) };
}
