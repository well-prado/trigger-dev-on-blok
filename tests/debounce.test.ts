// The rules of migrations/0036 and 0037, tried straight on a database: one debounce key has one delayed run, however calls meet.
//   TEST_DATABASE=postgres://postgres@127.0.0.1:5499/postgres bun test tests
import type { SQL } from "bun";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { rules } from "./rules.ts";

let db: SQL;
let close: () => Promise<void>;
let count = 0;
let env: string;
beforeAll(async () => ({ db, close } = await rules(/^(0007|0008|0009|0010|0011|0013|0014|0015|0016|0020|0023|0025|0032|0035|0036|0037)/)));
afterAll(() => close());
beforeEach(async () => {
  env = `env_${++count}`;
  await db`INSERT INTO environments (id, organization_id, project_id, slug, type, api_key_hash, api_key_sealed, max_concurrency) VALUES (${env}, 'org', 'p', ${env}, 'PRODUCTION', ${env}, 'sealed', 1000)`;
  await db`INSERT INTO workers (id, environment_id, version, content_hash, sdk_version, cli_version, queues) VALUES (${`worker_${env}`}, ${env}, '1', 'h', '4', '4', '{task/a}')`;
  await db`INSERT INTO worker_tasks (worker_id, task, file_path, queue, trigger_source) VALUES (${`worker_${env}`}, 'a', 'a.ts', 'task/a', 'STANDARD')`;
  await db`UPDATE environments SET current_worker_id = ${`worker_${env}`} WHERE id = ${env}`;
});

type Item = { n?: number; key?: string; delay?: number; most?: number; mode?: string; more?: object };
const start = async (items: Item[]) =>
  (await db`SELECT id FROM start_runs(${env}, NULL, ${items.map(({ n = 0, key, delay = 60, most = 3600, mode = "leading", more }, index) => ({
    index, id: `run_${++count}`, task: "a", payload: `${n}`, payloadType: "application/json", metadataType: "application/json", tags: [], priorityMs: 0, isTest: false, limits: null,
    delayedUntil: new Date(Date.now() + delay * 1000).toISOString(), debounce: key ? { key, delaySeconds: delay, maxDelaySeconds: most, mode } : null, ...more,
  }))}::jsonb)`).map(({ id }: { id: string }) => id) as string[];
const runs = async () => (await db`SELECT id, payload, execution_status AS state, debounce_key AS key FROM runs WHERE environment_id = ${env} ORDER BY created_at, id`).map((run: object) => ({ ...run })) as { id: string; payload: string; state: string; key: string | null }[];

test("lists of keys in every order, sent at once, neither wait for each other for ever nor make a second run", async () => {
  const keys = ["a", "b", "c", "d", "e"];
  const given = await Promise.all(Array.from({ length: 60 }, (_, n) => start([...keys.slice(n % 5), ...keys.slice(0, n % 5)].map((key) => ({ key })))));
  const made = await runs();
  expect(made.map(({ key }) => key).toSorted()).toEqual(keys);
  expect(new Set(given.flat())).toEqual(new Set(made.map(({ id }) => id)));
});

test("in one list the later items join the first, and only `trailing` changes its data", async () => {
  const leading = await start([{ n: 1, key: "l" }, { n: 2, key: "l" }]);
  const trailing = await start([{ n: 1, key: "t" }, { n: 2, key: "t", mode: "trailing" }, { n: 3 }]);
  expect([new Set(leading).size, new Set(trailing).size]).toEqual([1, 2]);
  expect((await runs()).map(({ payload }) => payload).toSorted()).toEqual(["1", "2", "3"]);
});

test("a run that left the delay gives its key up", async () => {
  const [first] = await start([{ key: "k" }]);
  await db`UPDATE runs SET snapshot_id = DEFAULT, execution_status = 'QUEUED', status = 'QUEUED' WHERE id = ${first!}`;
  const [second] = await start([{ key: "k" }]);
  expect(second).not.toBe(first);
  expect(await start([{ key: "k" }])).toEqual([second!]);
});

test("past the longest delay the key goes to a new run, and the one before keeps its time", async () => {
  const [first] = await start([{ key: "k", delay: 60 }]);
  const before = (await db`SELECT delayed_until FROM runs WHERE id = ${first!}`)[0].delayed_until;
  const [second] = await start([{ key: "k", delay: 60, most: 30 }]);
  expect(second).not.toBe(first);
  expect((await db`SELECT delayed_until FROM runs WHERE id = ${first!}`)[0].delayed_until).toEqual(before);
  expect((await runs()).map(({ key }) => key)).toEqual([null, "k"]);
});

test("a run held to a version is refused for a queue or a task that version does not have", async () => {
  const problem = async (task: string, version: string, queue: string | null) => (await db`SELECT trigger_problem(${env}, ${task}, NULL, ${version}, NULL, ${queue}, NULL) AS problem`)[0].problem;
  expect(await problem("a", "1", null)).toBeNull();
  expect(await problem("a", "1", "task/a")).toBeNull();
  expect(await problem("a", "1", "other")).toContain("Specified queue 'other' not found");
  expect(await problem("b", "1", null)).toContain("Task 'b' not found on locked version '1'");
  expect(await problem("a", "2", null)).toBe("Version 2 was not found in this environment");
});

test("calls that wait for one key at the same time all get its run", async () => {
  const [parent] = await start([{}]);
  for (let round = 0; round < 15; round++) {
    const more = { idempotencyKey: `same-${round}`, idempotencyExpiresAt: new Date(Date.now() + 60_000).toISOString(), parentRunId: parent, waits: true, fromWorker: "1", traceparent: `00-${"a".repeat(32)}-${"b".repeat(16)}-01` };
    const given = await Promise.all(Array.from({ length: 8 }, () => start([{ more }])));
    expect(new Set(given.flat()).size).toBe(1);
  }
});
