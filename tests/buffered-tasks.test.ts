// The rules of migrations/0035, tried straight on a database: every item accepted is in one run, however calls and clocks meet.
//   TEST_DATABASE=postgres://postgres@127.0.0.1:5499/postgres bun test tests
import type { SQL } from "bun";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { rules } from "./rules.ts";

let db: SQL;
let close: () => Promise<void>;
let count = 0;
let env: string;
beforeAll(async () => ({ db, close } = await rules(/^(0007|0008|0009|0010|0011|0013|0014|0015|0016|0020|0023|0025|0032|0035)/)));
afterAll(() => close());
beforeEach(async () => {
  env = `env_${++count}`;
  await db`INSERT INTO environments (id, organization_id, project_id, slug, type, api_key_hash, api_key_sealed, max_concurrency) VALUES (${env}, 'org', 'p', ${env}, 'PRODUCTION', ${env}, 'sealed', 1000)`;
  await db`INSERT INTO workers (id, environment_id, version, content_hash, sdk_version, cli_version) VALUES (${`worker_${env}`}, ${env}, '1', 'h', '4', '4')`;
  await db`INSERT INTO worker_tasks (worker_id, task, file_path, queue, trigger_source, buffer) VALUES (${`worker_${env}`}, 'many', 'a.ts', 'task/many', 'BUFFERED', '{}')`;
  await db`UPDATE environments SET current_worker_id = ${`worker_${env}`} WHERE id = ${env}`;
});

type Item = { n: number; key?: string; id?: string; size?: number };
const add = (items: Item[], most = 10, delayMs = 60_000) =>
  db`SELECT add_to_buffer(${env}, 'many', ${items.map(({ n, key = "", id = null, size = 1 }) => ({ packet: JSON.stringify({ data: `${n}`, dataType: "application/json" }), size, bufferKey: key, region: "", tags: [], isTest: false, idempotencyKey: id, idempotencyTtlMs: 60_000, requestId: null }))}::jsonb, ${most}, ${delayMs})`;
const due = () => db`SELECT close_due_windows(100)`;
/** The items of each run, with why its window closed. */
const ran = async () =>
  (await db`SELECT payload, buffer, status FROM runs WHERE environment_id = ${env} ORDER BY created_at, id`).map(({ payload, buffer, status }: any) => ({ items: JSON.parse(payload).items.map(({ data }: any) => Number(data)) as number[], why: buffer?.closeReason, status }));
const left = async () => (await db`SELECT CAST(COALESCE(sum(items), 0) AS integer) AS items, (SELECT CAST(count(*) AS integer) FROM buffer_items i JOIN buffer_windows w ON w.id = i.window_id WHERE w.environment_id = ${env}) AS rows FROM buffer_windows WHERE environment_id = ${env}`)[0];
const sorted = (all: number[]) => all.toSorted((a, b) => a - b);

test("many calls at once, with clocks that close windows between them, lose and repeat nothing", async () => {
  const calls = Array.from({ length: 60 }, (_, c) => Array.from({ length: 17 }, (_, i) => ({ n: c * 17 + i, key: `k${(c + i) % 4}` })));
  const clock = setInterval(() => void due(), 5);
  await Promise.all(calls.map((items) => add(items, 10, 20)));
  clearInterval(clock);
  await Bun.sleep(40);
  await Promise.all([due(), due(), due()]);
  await due();
  expect(await left()).toEqual({ items: 0, rows: 0 });
  const runs = await ran();
  expect(sorted(runs.flatMap(({ items }) => items))).toEqual(Array.from({ length: 1020 }, (_, i) => i));
  expect(runs.every(({ items }) => items.length <= 10)).toBe(true);
});

test("one item sent by many calls at once is in one window", async () => {
  await Promise.all(Array.from({ length: 20 }, (_, n) => add([{ n: 7, id: "same" }, { n: 100 + n }], 100)));
  expect(await left()).toEqual({ items: 21, rows: 21 });
});

test("a key counts again once its time is over", async () => {
  await add([{ n: 1, id: "a" }, { n: 2, id: "b" }]);
  await db`UPDATE buffer_seen SET expires_at = now() - interval '1 second' WHERE environment_id = ${env}`;
  await add([{ n: 3, id: "a" }]);
  await due();
  expect([await left(), (await db`SELECT CAST(count(*) AS integer) AS kept FROM buffer_seen WHERE environment_id = ${env}`)[0].kept]).toEqual([{ items: 3, rows: 3 }, 1]);
});

test("an item that comes after the time of its window is in the next one", async () => {
  await add([{ n: 1 }], 10, 1);
  await Bun.sleep(5);
  await add([{ n: 2 }]);
  expect([await ran(), await left()]).toEqual([[{ items: [1], why: "time", status: "QUEUED" }], { items: 1, rows: 1 }]);
});

test("an item with no room left closes the window before it, also in a window already open", async () => {
  const mega = 1024 * 1024;
  await add([{ n: 1, size: 2 * mega }]);
  await add([{ n: 2, size: 2 * mega }, { n: 3, size: mega }, { n: 4 }]);
  const windows = (await ran()).map(({ items, why }) => [items, why] as const).toSorted(([a], [b]) => a[0]! - b[0]!); // Made at the same instant.
  expect([windows, await left()]).toEqual([[[[1], "size"], [[2, 3], "size"]], { items: 1, rows: 1 }]);
});

test("a window whose task is gone becomes a failed run that keeps its items", async () => {
  await add([{ n: 1 }, { n: 2 }], 10, 1);
  await db`DELETE FROM worker_tasks WHERE worker_id = ${`worker_${env}`}`;
  await Bun.sleep(5);
  await due();
  expect(await ran()).toEqual([{ items: [1, 2], why: undefined, status: "SYSTEM_FAILURE" }]);
  const [{ message }] = await db`SELECT error ->> 'message' AS message FROM runs WHERE environment_id = ${env}`;
  expect(message).toBe(`This window of 2 buffered items couldn't run: "many" isn't in its environment's current version. Replay it once that's fixed.`);
});
