// Sends what changed to ClickHouse. The changes are taken and the lines sent in one step, so what ClickHouse did not take is
// still there the next time. A run sent twice replaces itself, and a counter says what it stands at, not what was added.
import { call, fail, Refused, type Context } from "../../clickhouse/lib/clickhouse.ts";

type Sql = { sql(text: string, params?: unknown[]): Promise<{ rows: { into_table: string; line: string }[] }> };
type Input = { most?: number };

const BYTES = 8_000_000;
const ROUNDS = 10;
const RUNS = "task_runs_v2";
/** Half of a character, which ClickHouse does not read. */
const HALF = /\\u(d[89ab][0-9a-f]{2}(?!\\ud[c-f][0-9a-f]{2})|(?<!\\ud[89ab][0-9a-f]{2}\\u)d[c-f][0-9a-f]{2})/gi;

async function send(ctx: Context, into: string, lines: string[]): Promise<number> {
  try {
    await call(ctx, { sql: `INSERT INTO trigger_dev.${into} FORMAT JSONEachRow`, lines: lines.join("\n"), settings: { async_insert: 0, type_json_skip_duplicated_paths: 1 } });
    return 0;
  } catch (err) {
    if (!(err instanceof Refused)) throw err;
    if (lines.length > 1) {
      const half = lines.length >> 1;
      return (await send(ctx, into, lines.slice(0, half))) + (await send(ctx, into, lines.slice(half)));
    }
    if (into !== RUNS) return 1;
    // One run whose output ClickHouse cannot hold: the rest of it is worth more than nothing.
    const { output, error, ...run } = JSON.parse(lines[0]!);
    if (output?.data === undefined && error?.data === undefined) throw fail("provider_rejected", err.message);
    await send(ctx, into, [JSON.stringify(run)]);
    return 1;
  }
}

export default async function execute({ most = 2000 }: Input, ctx: Context & Sql) {
  let copied = 0, sent = 0, cut = 0;
  for (let round = 0; round < ROUNDS; round++) {
    const { rows } = await ctx.sql(
      "SELECT into_table, line FROM take_lines(CAST($1 AS integer), $2) UNION ALL SELECT into_table, line FROM take_run_metrics(CAST($1 AS integer))",
      [most, BYTES],
    );
    if (rows.length === 0) break;
    for (const [into, some] of Map.groupBy(rows, (row) => row.into_table)) {
      cut += await send(ctx, into, some.map(({ line }) => line.replace(HALF, "\\ufffd")));
      sent += some.length;
      if (into === RUNS) copied += some.length;
    }
  }
  return { copied, sent, cut };
}
