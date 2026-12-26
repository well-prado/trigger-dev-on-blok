// The rules of migrations/0030, tried straight on a database: an action over many runs goes on where it was and touches each once.
//   TEST_DATABASE=postgres://postgres@127.0.0.1:5499/postgres bun test tests
import type { SQL } from "bun";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { rules } from "./rules.ts";

let db: SQL;
let close: () => Promise<void>;
let count = 0;
let env: string;
beforeAll(async () => ({ db, close } = await rules(/^(0007|0008|0009|0010|0011|0013|0014|0015|0016|0018|0020|0023|0025|0030|0032)/)));
afterAll(() => close());
beforeEach(async () => {
  env = `env_${++count}`;
  await db`INSERT INTO environments (id, organization_id, project_id, slug, type, api_key_hash, api_key_sealed, max_concurrency) VALUES (${env}, 'org', 'p', ${env}, 'PRODUCTION', ${env}, 'sealed', 1000)`;
});

/** Runs made at the same moment, which only their ids put in order. */
async function made(many: number) {
  await db`INSERT INTO runs (id, environment_id, task, execution_status, status, note, payload_type, queue, trigger_function, max_attempts, ready_at)
    SELECT 'run_' || ${env.slice(4)} || 'x' || lpad(CAST(n AS text), 6, '0'), ${env}, 'a', 'QUEUED', 'QUEUED', 'made', 'application/json', 'task/a', 'trigger', 3, now() FROM generate_series(1, ${many}) n`;
}
const start = async (action: string, filter: object = {}) => (await db`SELECT * FROM start_bulk_action(${env}, ${action}, NULL, NULL, ${filter}::jsonb, NULL)`)[0];
const move = async (id: string, most = 10) => (await db`SELECT move_bulk_action(${id}, ${most}) AS more`)[0].more;
const read = async (id: string) => (await db`SELECT status, total, succeeded, failed FROM bulk_actions WHERE id = ${id}`)[0];

test("many servers that move it at once cancel each run once", async () => {
  await made(95);
  await db`UPDATE runs SET snapshot_id = DEFAULT, execution_status = 'FINISHED', status = 'COMPLETED' WHERE environment_id = ${env} AND id LIKE '%5'`;
  const { id } = await start("cancel");
  const answers = await Promise.all(Array.from({ length: 12 }, () => move(id)));
  expect(answers.filter(Boolean).length).toBe(9);
  expect(await read(id)).toEqual({ status: "COMPLETED", total: 95, succeeded: 85, failed: 10 });
  const [{ marked, kept, reasons }] = await db`SELECT CAST(count(*) FILTER (WHERE bulk_actions = ARRAY[${id}]) AS integer) AS marked, CAST(count(*) FILTER (WHERE status = 'COMPLETED') AS integer) AS kept,
    (SELECT CAST(count(*) AS integer) FROM bulk_action_failures WHERE bulk_action_id = ${id} AND reason = 'Already finished') AS reasons FROM runs WHERE environment_id = ${env}`;
  expect([marked, kept, reasons]).toEqual([95, 10, 10]);
});

test("a replay does not find the runs it made", async () => {
  await made(25);
  const { id } = await start("replay", { to: new Date().toISOString() });
  while (await move(id));
  expect(await read(id)).toMatchObject({ status: "COMPLETED", succeeded: 25, failed: 0 });
  const [{ all, from }] = await db`SELECT CAST(count(*) AS integer) AS all, CAST(count(DISTINCT replayed_from) AS integer) AS from FROM runs WHERE environment_id = ${env}`;
  expect([all, from]).toEqual([50, 25]);
});

test("an action that was stopped goes no further", async () => {
  await made(25);
  const { id } = await start("cancel");
  expect(await move(id)).toBe(true);
  await db`UPDATE bulk_actions SET status = 'ABORTED' WHERE id = ${id}`;
  expect(await move(id)).toBe(false);
  expect(await read(id)).toMatchObject({ status: "ABORTED", succeeded: 10 });
});

test("three replays at a time, but one that stands still does not count", async () => {
  await made(1);
  const asked = await Promise.all(Array.from({ length: 6 }, () => start("replay")));
  expect(asked.filter(({ problem }) => problem === "too_many").length).toBe(3);
  expect((await start("cancel")).problem).toBeNull();
  await db`UPDATE bulk_actions SET moved_at = now() - interval '31 minutes' WHERE id = ${asked.find(({ id }) => id).id}`;
  expect((await start("replay")).problem).toBeNull();
});
