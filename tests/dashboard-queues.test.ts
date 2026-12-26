// The rules of migrations/0120, tried straight on a database: what holds a waiting run, and the time the pages of the queues show.
//   TEST_DATABASE=postgres://postgres@127.0.0.1:5499/postgres bun test tests
import type { SQL } from "bun";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rules } from "./rules.ts";

let db: SQL;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ db, close } = await rules(/\.sql$/));
  await db`INSERT INTO environments (id, organization_id, project_id, slug, type, api_key_hash, api_key_sealed, max_concurrency, burst_factor) VALUES ('e', 'org', 'p', 'e', 'PRODUCTION', 'e', 'sealed', 10, 1.5)`;
  await db`INSERT INTO queues ${db([
    { id: "q", environment_id: "e", name: "jobs", type: "NAMED", concurrency_limit: 2, total_limit: 40 },
    { id: "l", environment_id: "e", name: "limit/api", type: "NAMED", concurrency_limit: 1, total_limit: null },
  ])}`;
}, 60_000);
afterAll(() => close());

let made = 0;
async function run(state: string, key: string | null, limits: object[] = []) {
  const id = `run_${++made}`;
  const status = state === "QUEUED" ? "QUEUED" : "EXECUTING";
  await db`INSERT INTO runs ${db({ id, environment_id: "e", task: "t", execution_status: state, status, note: "made", payload: "{}", payload_type: "application/json", queue: "jobs", trigger_function: "trigger", max_attempts: 3, concurrency_key: key, limits, ready_at: new Date() })}`;
  return id;
}
const waits = async (id: string) => (await db`SELECT run_waiting(CAST(r AS runs)) AS waiting FROM runs r WHERE id = ${id}`)[0].waiting;

test("a waiting run knows how full its queue, its key, its limits and the environment are", async () => {
  await run("EXECUTING", "acme", [{ queue: "limit/api" }]);
  await run("EXECUTING", "globex");
  const id = await run("QUEUED", "acme", [{ queue: "limit/api", concurrencyKey: "eu" }, { queue: "limit/api" }]);
  await run("QUEUED", "globex");
  expect(await waits(id)).toEqual({
    queued: 2, running: 2, concurrencyLimit: 2, env: { running: 2, limit: 15, baseLimit: 10 },
    // No limit is above the environment's.
    total: { running: 2, limit: 10 },
    concurrencyKey: { key: "acme", queued: 1, running: 1, limitOverride: null },
    limits: [
      { name: "api", paused: false, queued: 1, perKey: { key: "eu", running: 0, limit: 1 }, total: null },
      { name: "api", paused: false, queued: 1, perKey: { key: "acme", running: 1, limit: 1 }, total: null },
    ],
  });
  await db`INSERT INTO queue_key_limits (queue_id, key, concurrency_limit, expires_at) VALUES ('q', 'acme', 7, now() + interval '1 hour'), ('q', 'globex', 7, now() - interval '1 hour')`;
  expect((await waits(id)).concurrencyKey.limitOverride).toBe(7);
  expect((await db`SELECT key_override(CAST(q AS queues), 'globex') AS n FROM queues q WHERE id = 'q'`)[0].n).toBeNull();
});

test("a run that goes on waits for nothing", async () => expect(await waits(await run("EXECUTING", null))).toBeNull());

test("the time asked for, else the one last picked, else an hour, and never past 30 days", async () => {
  const span = async (asked: object, usual: string | null) => {
    const [w] = await db`SELECT CAST(w."to" - w."from" AS text) AS length, milliseconds(now()) - w."to" AS late FROM queue_window(${asked}::jsonb, ${usual}) w`;
    return [Number(w.length) / 60_000, Number(w.late)];
  };
  expect(await span({}, null)).toEqual([60, 0]);
  expect(await span({}, "7d")).toEqual([10_080, 0]);
  expect(await span({ period: "15m" }, "7d")).toEqual([15, 0]);
  expect(await span({ period: "31d" }, "nonsense")).toEqual([60, 0]);
  expect(await span({ from: "0" }, null)).toEqual([43_200, 0]);
  const now = Date.now();
  expect((await span({ from: String(now - 600_000), to: String(now - 300_000) }, null))[0]).toBe(5);
  // Before what is kept: nothing, not a time that ends before it starts.
  expect((await span({ from: "1", to: "2" }, null))[0]).toBe(0);
});
