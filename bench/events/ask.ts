// Asks Postgres and ClickHouse the same questions and says how long each took: bun ask.ts [rounds]
//   POSTGRES=postgres://.. CLICKHOUSE=http://..
import { SQL } from "bun";

const db = new SQL(process.env.POSTGRES ?? "postgres://postgres@127.0.0.1:5498/postgres", { max: 1 });
const rounds = Number(process.argv[2] ?? 5);
const postgres = async (sql: string) => [...(await db.unsafe(sql))].length;
const clickhouse = async (sql: string) => {
  const res = await fetch(process.env.CLICKHOUSE ?? "http://127.0.0.1:8123", { method: "POST", body: `${sql} FORMAT JSONEachRow` });
  const text = await res.text();
  if (!res.ok) throw new Error(text.slice(0, 400));
  return text.split("\n").filter(Boolean).length;
};
const traces = (await (await fetch(`${process.env.CLICKHOUSE ?? "http://127.0.0.1:8123"}/?query=${encodeURIComponent("SELECT DISTINCT trace_id FROM events WHERE environment_id = 'env_0' AND cityHash64(trace_id) % 5000 = 1 LIMIT 50")}`)).text()).trim().split("\n");
const words = ["271828", "314159", "141421", "173205", "57721"];
const [week, day] = [["2026-12-01 00:00:00", "2026-12-07 23:46:40"], ["2026-12-06 23:46:40", "2026-12-07 23:46:40"]];
const within = (column: string, [from, to]: string[]) => `${column} >= '${from}' AND ${column} < '${to}'`;
const many = (sql: string) => Array.from({ length: rounds }, () => sql);

// name: [Postgres, ClickHouse]
const questions: Record<string, [string[], string[]]> = {
  "a trace": [traces.map((id) => `SELECT * FROM events WHERE trace_id = '${id}'`), traces.map((id) => `SELECT * FROM events WHERE trace_id = '${id}'`)],
  "newest errors with a word, one day": [
    many(`SELECT * FROM events WHERE environment_id = 'env_0' AND ${within("started_at", day)} AND level = 'ERROR' AND message ~ '\\ypayment\\y' ORDER BY started_at DESC LIMIT 50`),
    many(`SELECT * FROM events WHERE environment_id = 'env_0' AND ${within("started_at", day)} AND level = 'ERROR' AND hasToken(message, 'payment') ORDER BY started_at DESC LIMIT 50`),
  ],
  "a rare word, 7 days": [
    // Left to itself it walks back through time instead, for 14 s: it takes a rare word for a common one.
    words.map((word) => `WITH found AS MATERIALIZED (SELECT * FROM events WHERE environment_id = 'env_0' AND to_tsvector('simple', message) @@ to_tsquery('simple', '${word}') AND level <> 'TRACE') SELECT * FROM found ORDER BY started_at DESC LIMIT 50`),
    words.map((word) => `SELECT * FROM events WHERE environment_id = 'env_0' AND hasToken(message, '${word}') ORDER BY started_at DESC LIMIT 50`),
  ],
  "runs per hour and status, 7 days": [
    many(`SELECT date_trunc('hour', created_at) AS hour, status, count(*) FROM runs WHERE environment_id = 'env_0' AND ${within("created_at", week)} GROUP BY 1, 2 ORDER BY 1`),
    many(`SELECT toStartOfHour(created_at) AS hour, status, count() FROM runs WHERE environment_id = 'env_0' AND ${within("created_at", week)} GROUP BY 1, 2 ORDER BY 1`),
  ],
  "duration of each task (p50, p95), 7 days": [
    many(`SELECT task, percentile_cont(ARRAY[0.5, 0.95]) WITHIN GROUP (ORDER BY extract(epoch FROM finished_at - started_at)) FROM runs WHERE environment_id = 'env_0' AND ${within("created_at", week)} GROUP BY 1`),
    many(`SELECT task, quantiles(0.5, 0.95)(finished_at - started_at) FROM runs WHERE environment_id = 'env_0' AND ${within("created_at", week)} GROUP BY 1`),
  ],
  ...Object.fromEntries(
    [["a big environment, 7 days", "env_0", week], ["a big environment, one day", "env_0", day], ["a small environment, 7 days", "env_7", week]].map(([name, env, time]) => [
      `an attribute summed by another: ${name}`,
      [
        many(`SELECT date_trunc('day', started_at) AS day, properties ->> 'model' AS model, sum(CAST(properties ->> 'tokens' AS bigint)) FROM events WHERE environment_id = '${env}' AND ${within("started_at", time as string[])} GROUP BY 1, 2`),
        many(`SELECT toDate(started_at) AS day, properties.model AS model, sum(properties.tokens) FROM events WHERE environment_id = '${env}' AND ${within("started_at", time as string[])} GROUP BY 1, 2`),
      ] as [string[], string[]],
    ]),
  ),
};

async function ask(run: (sql: string) => Promise<number>, list: string[]) {
  const times: number[] = [];
  let rows = 0;
  await run(list[0]!); // Once unmeasured: what is asked often is in memory.
  for (const sql of list) {
    const before = performance.now();
    rows += await run(sql);
    times.push(performance.now() - before);
  }
  times.sort((a, b) => a - b);
  return { p50: Number(times[Math.floor(times.length / 2)]!.toFixed(1)), worst: Number(times.at(-1)!.toFixed(1)), rows };
}

const table = [];
for (const [question, [ours, theirs]] of Object.entries(questions)) {
  const [p, c] = [await ask(postgres, ours), await ask(clickhouse, theirs)];
  table.push({ question, "postgres p50 ms": p.p50, "clickhouse p50 ms": c.p50, rows: `${p.rows} / ${c.rows}` });
}
console.table(table);

// What 4 writers add in 10 s, 1000 events at a time, as an exporter sends them; in tables of their own.
async function write(add: (rows: string) => Promise<unknown>, rows: (from: number) => string) {
  let batches = 0;
  const end = Date.now() + 10_000;
  await Promise.all(Array.from({ length: 4 }, async () => { while (Date.now() < end) await add(rows(batches++ * 1000)); }));
  return batches * 100;
}
const event = (i: number) => [`env_${i % 20}`, crypto.randomUUID().replaceAll("-", ""), crypto.randomUUID().slice(0, 13), "", `run_${i}`, "INTERNAL", "INFO", `order ${i} sent for cust_${i % 977}`, "2026-12-03 10:00:00", 0, false, { tokens: i % 4000, model: "claude-opus-5" }];
const batch = (from: number) => JSON.stringify(Array.from({ length: 1000 }, (_, i) => event(from + i)));
const pool = new SQL(process.env.POSTGRES ?? "postgres://postgres@127.0.0.1:5498/postgres", { max: 4 });
await pool.unsafe("DROP TABLE IF EXISTS written; CREATE TABLE written (LIKE events INCLUDING INDEXES)").simple();
await clickhouse("SELECT 1");
const url = process.env.CLICKHOUSE ?? "http://127.0.0.1:8123";
const command = async (body: string) => { const res = await fetch(url, { method: "POST", body }); if (!res.ok) throw new Error((await res.text()).slice(0, 300)); };
await command("DROP TABLE IF EXISTS written");
await command("CREATE TABLE written AS events");
const perSecond = {
  postgres: await write((rows) => pool`INSERT INTO written SELECT e ->> 0, e ->> 1, e ->> 2, e ->> 3, e ->> 4, e ->> 5, e ->> 6, e ->> 7, (e ->> 8)::timestamptz, (e ->> 9)::bigint, (e ->> 10)::boolean, e -> 11 FROM json_array_elements(${rows}::text::json) e`, batch),
  clickhouse: await write((rows) => command(`INSERT INTO written SETTINGS async_insert = 1, wait_for_async_insert = 1 FORMAT JSONCompactEachRow\n${JSON.parse(rows).map((row: unknown) => JSON.stringify(row)).join("\n")}`), batch),
};
console.log("events written a second, 4 writers:", perSecond);
await pool.unsafe("DROP TABLE written");
await command("DROP TABLE written");
await pool.close();
await db.close();
