// Answers a question of the query page or of a widget, with what they show around the rows.
import type { Context } from "../../clickhouse/lib/clickhouse.ts";
import { ask, type Question } from "../lib/ask.ts";

/** The filters above a widget, and the column each one is about. */
const COLUMNS = {
  taskIdentifiers: "task_identifier",
  queues: "queue",
  responseModels: "response_model",
  promptSlugs: "prompt_slug",
  promptVersions: "prompt_version",
  operations: "operation_id",
  providers: "gen_ai_system",
} as const;

type Asked = Omit<Question, "environment" | "names" | "only"> & Partial<Record<keyof typeof COLUMNS, (string | number)[] | null>>;
type Input = { asked: Asked; environment: Question["environment"]; names?: Question["names"] };

export default async function execute({ asked, environment, names }: Input, ctx: Context & { now: number }) {
  const { query, scope, period, from, to, fillGaps, minBucketSeconds } = asked;
  const only = Object.fromEntries(Object.entries(COLUMNS).map(([filter, column]) => [column, asked[filter as keyof typeof COLUMNS] ?? []]));
  const { range, ...answer } = await ask({ query, scope, period, from, to, fillGaps, minBucketSeconds, environment, names, only }, ctx);
  return { ...answer, timeRange: { from: range.from.toISOString(), to: range.to.toISOString() } };
}
