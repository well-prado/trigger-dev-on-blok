// The rules of migrations/0027 and 0028: which runs go to ClickHouse, as what, and how many questions a project asks at a time.
//   TEST_DATABASE=postgres://postgres@127.0.0.1:5499/postgres bun test tests
import type { SQL } from "bun";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { rules } from "./rules.ts";

let db: SQL;
let close: () => Promise<void>;
let count = 0;
beforeAll(async () => {
  ({ db, close } = await rules(/^(0007|0008|0009|0010|0011|0013|0014|0015|0016|0018|0020|0021|0023|0025|0027|0028|0032)/));
  await db`INSERT INTO environments (id, organization_id, project_id, slug, type, api_key_hash, api_key_sealed, max_concurrency) VALUES ('env', 'org', 'p', 'dev', 'DEVELOPMENT', 'env', 'sealed', 10)`;
});
afterAll(() => close());
beforeEach(async () => {
  await db`DELETE FROM runs`;
  await db`DELETE FROM analytics`;
  await db`DELETE FROM run_changes`;
  await db`DELETE FROM queue_counters`;
  await db`DELETE FROM run_metrics`;
});

async function made(set: Record<string, unknown> = {}) {
  const id = `run_${String(++count).padStart(8, "0")}`;
  const run = { id, environment_id: "env", task: "a", execution_status: "QUEUED", status: "QUEUED", note: "made", payload_type: "application/json", queue: "task/a", trigger_function: "trigger", max_attempts: 3, ready_at: new Date(), ...set };
  await db`INSERT INTO runs ${db(run)}`;
  return id;
}
const start = () => db`SELECT start_analytics(1)`;
const take = async (most = 100, bytes = 1_000_000) => (await db`SELECT line FROM take_lines(${most}, ${bytes}) WHERE into_table = 'task_runs_v2'`).map(({ line }: { line: string }) => JSON.parse(line));
const ids = async (most?: number, bytes?: number) => (await take(most, bytes)).map((run) => run.friendly_id);

test("nothing is noted until there is a store, and then the runs there are go to it", async () => {
  const before = await made();
  expect(await ids()).toEqual([]);
  await start();
  const after = await made();
  expect(await ids()).toEqual([before, after]);
  expect(await ids()).toEqual([]);
});

test("a run that changed many times goes once, as it is now, and a later copy is newer", async () => {
  await start();
  const id = await made();
  await db`UPDATE runs SET tags = '{x}' WHERE id = ${id}`;
  await db`UPDATE runs SET tags = '{x,y}' WHERE id = ${id}`;
  const [first, ...more] = await take();
  expect([first.tags, more]).toEqual([["x", "y"], []]);
  await db`UPDATE runs SET tags = '{z}' WHERE id = ${id}`;
  const [second] = await take();
  expect(second.tags).toEqual(["z"]);
  expect(second._version).toBeGreaterThan(first._version);
});

test("a copy that did not arrive is taken again", async () => {
  await start();
  const id = await made();
  await db.begin(async (tx) => {
    await tx`SELECT line FROM take_lines(100, 1000)`;
    throw new Error("not sent");
  }).catch(() => {});
  expect(await ids()).toEqual([id]);
});

test("a store nobody kept for a day gets no more changes, and all of them when it is back", async () => {
  await start();
  await db`UPDATE analytics SET copied_at = now() - interval '2 days'`;
  const id = await made();
  expect(await ids()).toEqual([]);
  await start();
  expect(await ids()).toEqual([id]);
});

test("as many as asked at a time, and no more once their outputs are many bytes", async () => {
  await start();
  const all = [];
  for (let i = 0; i < 4; i++) all.push(await made({ output: JSON.stringify("x".repeat(500)), output_type: "application/json" }));
  expect(await ids(1)).toEqual([all[0]]);
  expect(await ids(100, 600)).toEqual([all[1], all[2]]);
  expect(await ids(100, 1)).toEqual([all[3]]);
});

test("only an output that is JSON goes along, without the wrapping of superjson", async () => {
  await start();
  const outputs = [
    ["{\n \"a\": 1}", "application/json", { data: { a: 1 } }], ['{"json":{"b":2},"meta":{}}', "application/super+json", { data: { b: 2 } }],
    ["{\"a\"", "application/json", {}], ["packets/x.json", "application/store", {}], ["plain", "text/plain", {}], [null, null, {}],
  ] as const;
  for (const [output, output_type] of outputs) await made({ output, ...(output_type && { output_type }) });
  expect((await take()).map((run) => run.output)).toEqual(outputs.map(([, , sent]) => sent));
});

test("a project asks so many questions at a time, and an old one no longer counts", async () => {
  const slot = async (project = "p") => (await db`SELECT take_question_slot(${project}, 3) AS slot`)[0].slot as string | null;
  const four = await Promise.all([slot(), slot(), slot(), slot()]);
  expect(four.filter(Boolean)).toHaveLength(3);
  expect(await slot("another")).toBeString();
  await db`DELETE FROM question_slots WHERE id = ${four.find(Boolean)!}`;
  expect(await slot()).toBeString();
  expect(await slot()).toBeNull();
  await db`UPDATE question_slots SET until = now()`;
  expect(await slot()).toBeString();
});

const queues = async () => (await db`SELECT line FROM take_lines(100, 1000000) WHERE into_table = 'queue_metrics_raw_v1'`).map(({ line }: { line: string }) => JSON.parse(line));
const move = (id: string, execution_status: string, status: string, set: object = {}) => db`UPDATE runs SET ${db({ execution_status, status, snapshot_id: `snapshot_${crypto.randomUUID()}`, ...set })} WHERE id = ${id}`;

test("a queue counts what happened to its runs, from 0, and goes on from there", async () => {
  await start();
  const id = await made({ queue: "q" });
  await made({ queue: "q" });
  await move(id, "PENDING_EXECUTING", "DEQUEUED");
  const told = (rows: any[]) => rows.filter((row) => row.op !== "gauge").map(({ op, concurrency_key, cumulative }) => [op, concurrency_key, cumulative]);
  expect(told(await queues())).toEqual([["enqueue", "", 0], ["enqueue", "", 2], ["started", "", 0], ["started", "", 1]]);
  await move(id, "QUEUED", "QUEUED", { ready_at: new Date(Date.now() - 5_000) });
  await move(id, "PENDING_EXECUTING", "DEQUEUED");
  const again = await queues();
  expect(told(again)).toEqual([["nack", "", 0], ["nack", "", 1], ["started", "", 2]]);
  expect(again.find((row) => row.op === "started").wait_ms).toBeWithin(4_900, 7_000);
  await move(id, "FINISHED", "CANCELED");
  expect(told(await queues())).toEqual([["ack", "", 0], ["ack", "", 1]]);
});

test("a counter is always larger later, also after it began again", async () => {
  await start();
  await made({ queue: "o" });
  // Larger than a number of JavaScript holds.
  const key = async (): Promise<bigint[]> => (await db`SELECT line FROM take_lines(100, 1000000) WHERE line LIKE '%"enqueue"%'`).map(({ line }: { line: string }) => BigInt(/"order_key"\s*:\s*(\d+)/.exec(line)![1]!));
  const first = await key();
  await made({ queue: "o" });
  const second = await key();
  await db`UPDATE queue_counters SET counted_from = counted_from - interval '2 days', counted_at = now() - interval '2 days'`;
  await db`UPDATE analytics SET copied_at = now() - interval '2 minutes'`;
  await take();
  await made({ queue: "o" });
  const third = await key();
  expect([first.length, second.length, third.length]).toEqual([2, 1, 2]);
  expect(first[0]! < first[1]! && first[1]! < second[0]! && second[0]! - 172_800n * 10n ** 9n < third[0]!).toBe(true);
});

test("a queue tells how full it was at its fullest, though all was over when it was measured", async () => {
  await start();
  await db`INSERT INTO queues (environment_id, name, type, concurrency_limit) VALUES ('env', 'full', 'NAMED', 1)`;
  const [a, b] = [await made({ queue: "full" }), await made({ queue: "full" })];
  for (const id of [a, b]) await move(id, "PENDING_EXECUTING", "DEQUEUED"), await move(id, "EXECUTING", "EXECUTING", { attempt: 1, started_at: new Date() }), await move(id, "FINISHED", "COMPLETED");
  const [gauge, ...more] = (await queues()).filter((row) => row.op === "gauge");
  expect(more).toEqual([]);
  expect(gauge).toMatchObject({ queue_name: "full", concurrency_key: "", queued: 2, running: 1, queue_limit: 1, env_queued: 2, env_running: 1, env_limit: 10, throttled: 0 });
});

test("runs that wait are measured without a move, by queue, and a key that moved for itself", async () => {
  await start();
  for (const concurrency_key of ["a", "a", "b"]) await made({ queue: "keyed", concurrency_key, ready_at: new Date(Date.now() - 1_000) });
  const gauges = (rows: any[]) => rows.filter((row) => row.op === "gauge").map(({ concurrency_key, queued, ck_backlogged, ck_max_wait_ms }) => [concurrency_key, queued, ck_backlogged, ck_max_wait_ms >= 1_000]).sort();
  expect(gauges(await queues())).toEqual([["", 3, 2, true], ["a", 2, 0, false], ["b", 1, 0, false]]);
  expect(await queues()).toEqual([]);
  await db`UPDATE analytics SET measured_at = now() - interval '10 seconds'`;
  expect(gauges(await queues())).toEqual([["", 3, 2, true]]);
});

test("what a run measured goes along with its project, and each minute how many runs wait", async () => {
  const store = (rows: object[]) => db`SELECT CAST(store_run_metrics(${rows}) AS integer) AS n`.then(([{ n }]: any) => n);
  expect(await store([{ environment_id: "env", metric_name: "x" }])).toBe(0);
  await start();
  expect(await store([{ environment_id: "env", metric_name: "x" }, { environment_id: "nowhere", metric_name: "y" }])).toBe(1);
  await made();
  await take();
  await db`UPDATE analytics SET copied_at = now() - interval '2 minutes'`;
  await take();
  const lines = (await db`SELECT * FROM take_run_metrics(10)`).map((row: any) => [row.into_table, JSON.parse(row.line)]);
  expect(lines).toEqual([["metrics_v1", { organization_id: "org", project_id: "p", environment_id: "env", metric_name: "x" }], ["metrics_v1", expect.objectContaining({ metric_name: "queue.size.queued", value: 1, project_id: "p" })]]);
  expect(await db`SELECT * FROM take_run_metrics(10)`).toHaveLength(0);
});
