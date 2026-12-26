// The rules of migrations/0018, tried straight on a database: what the cloud says about a sandbox and what its run becomes.
//   TEST_DATABASE=postgres://postgres@127.0.0.1:5499/postgres bun test tests
import type { SQL } from "bun";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { rules } from "./rules.ts";

let db: SQL;
let close: () => Promise<void>;
let count = 0;
let env: string;
beforeAll(async () => ({ db, close } = await rules(/^(0007|0008|0009|0010|0011|0013|0014|0015|0016|0018|0020|0023|0025|0032)/)));
afterAll(() => close());

beforeEach(async () => {
  await db`UPDATE sandboxes SET state = 'ended'`;
  await db`DELETE FROM runs`;
  env = `env_${++count}`;
  await db`INSERT INTO environments (id, organization_id, project_id, slug, type, api_key_hash, api_key_sealed, max_concurrency)
    VALUES (${env}, 'org', 'p', ${env}, 'PRODUCTION', ${env}, 'sealed', 1000)`;
  const [{ id }] = await db`SELECT register_worker(${env}, '{"contentHash": "a", "packageVersion": "4.9.10"}'::jsonb, '[{"id": "a", "filePath": "a.ts", "queue": "task/a", "triggerSource": "STANDARD"}]'::jsonb, '[]'::jsonb) ->> 'id' AS id`;
  await db`INSERT INTO deployments (id, environment_id, worker_id, version, short_code, status, content_hash, runtime, image_reference, triggered_by, triggered_via)
    SELECT ${`deployment_${count}`}, ${env}, w.id, w.version, ${`short${count}`}, 'DEPLOYED', 'a', 'node', 'example/task:1', 'me', 'cli' FROM workers w WHERE w.id = ${id}`;
});

async function made() {
  const id = `run_${String(++count).padStart(8, "0")}`;
  await db`INSERT INTO runs (id, environment_id, task, execution_status, status, note, payload_type, queue, trigger_function, max_attempts, ready_at)
    VALUES (${id}, ${env}, 'a', 'QUEUED', 'QUEUED', 'made', 'application/json', 'task/a', 'trigger', 3, now())`;
  return id;
}
const take = async (most = 100) => [...(await db`SELECT * FROM take_for_sandboxes(${most})`)] as { name: string; queue: string }[];
const move = (id: string, state: string) => db`UPDATE runs SET snapshot_id = DEFAULT, execution_status = ${state}, status = 'COMPLETED', note = 'moved' WHERE id = ${id}`;
const run = async (id: string) => (await db`SELECT execution_status AS state, snapshot_id AS snapshot, due_at < now() + interval '1 second' AS due, due_at > now() + interval '1 hour' AS patient, lost_starts AS lost FROM runs WHERE id = ${id}`)[0];
const box = async (name: string) => (await db`SELECT state, runner, waits_in AS "waitsIn", sandbox_metadata(s) ->> 'TRIGGER_RUNNER_ID' AS told FROM sandboxes s WHERE name = ${name}`)[0];
const says = async (name: string, type: string, more = {}) => [...(await db`SELECT * FROM see_sandbox(${{ sandbox_id: `sbx_${name}`, name, type, ...more }}::json)`)];

/** A run in a sandbox whose runner has started it. */
async function running() {
  const id = await made();
  const [{ name }] = await take();
  await says(name, "running");
  await move(id, "EXECUTING");
  return { id, name };
}
/** One that waits, in a frozen sandbox. */
async function frozen() {
  const { id, name } = await running();
  await move(id, "EXECUTING_WITH_WAITPOINTS");
  await db`UPDATE sandboxes SET state = 'freezing' WHERE name = ${name}`;
  expect(await says(name, "frozen")).toEqual([]);
  return { id, name };
}

test("each ready run gets one sandbox, however many servers look", async () => {
  const ids = await Promise.all(Array.from({ length: 40 }, made));
  const taken = (await Promise.all(Array.from({ length: 8 }, () => take(10)))).flat().concat(await take());
  expect(taken.length).toBe(ids.length);
  expect(new Set(taken.map(({ name }) => name)).size).toBe(ids.length);
  expect(taken.every(({ queue }) => queue === "sandbox-starts")).toBe(true);
});

test("a run may wait for a free host for hours, and its runner has a minute once it started", async () => {
  const id = await made();
  const [{ name }] = await take();
  expect((await run(id)).patient).toBe(true);
  await says(name, "running");
  expect((await run(id)).patient).toBe(false);
  expect((await run(id)).state).toBe("PENDING_EXECUTING");
});

test("a frozen run waits, and comes back under another runner name", async () => {
  const { id, name } = await frozen();
  expect((await run(id)).state).toBe("SUSPENDED");
  expect(await take()).toEqual([]);
  await move(id, "QUEUED");
  expect(await take()).toEqual([{ name, queue: "sandbox-resumes" }]);
  const { runner, told, state } = await box(name);
  expect([runner, state]).toEqual([told, "resuming"]);
  expect(runner).not.toBe(name);
});

test("a run that went on while its memory was written is resumed at once", async () => {
  const { id, name } = await running();
  await move(id, "EXECUTING_WITH_WAITPOINTS");
  await db`UPDATE sandboxes SET state = 'freezing' WHERE name = ${name}`;
  await move(id, "EXECUTING");
  expect(await says(name, "frozen")).toEqual([{ name, queue: "sandbox-resumes" }]);
  expect((await run(id)).state).toBe("EXECUTING");
});

test("a run cancelled while its memory was written leaves nothing to resume", async () => {
  const { id, name } = await running();
  await move(id, "EXECUTING_WITH_WAITPOINTS");
  await db`UPDATE sandboxes SET state = 'freezing' WHERE name = ${name}`;
  await move(id, "PENDING_CANCEL");
  await move(id, "FINISHED");
  expect(await says(name, "frozen")).toEqual([{ name, queue: "sandbox-removals" }]);
});

test("an event told again changes nothing", async () => {
  const { id, name } = await frozen();
  const before = [await run(id), await box(name)];
  for (const type of ["running", "frozen", "resumed", "freeze_failed"]) expect(await says(name, type)).toEqual([]);
  expect([await run(id), await box(name)]).toEqual(before);
});

test("a sandbox that never started gives its run to another", async () => {
  const id = await made();
  const [{ name }] = await take();
  await says(name, "failed", { reason: "host_lost", started: false });
  expect(await run(id)).toMatchObject({ state: "QUEUED", lost: 1 });
  expect((await take())[0]!.name).not.toBe(name);
});

test("a sandbox that dies in the middle of its run is found out at once", async () => {
  const { id, name } = await running();
  await says(name, "failed", { reason: "out_of_memory", started: true });
  expect((await run(id)).due).toBe(true);
});

test("a sandbox that ends after its run changes nothing in it", async () => {
  const { id, name } = await running();
  await move(id, "FINISHED");
  const before = await run(id);
  await says(name, "exited", { reason: "code 0", started: true });
  expect(await run(id)).toEqual(before);
  expect((await box(name)).state).toBe("ended");
});

test("a frozen sandbox that is lost costs its run an attempt, and the next one starts anew", async () => {
  const { id, name } = await frozen();
  await move(id, "QUEUED");
  await take();
  await says(name, "failed", { reason: "restore_failed", started: true });
  expect((await run(id)).state).toBe("QUEUED");
  expect((await take())[0]).toMatchObject({ queue: "sandbox-starts" });
});

test("a cloud that refuses gives the run back, once", async () => {
  const id = await made();
  const [{ name }] = await take();
  const refuse = async () => (await db`SELECT refuse_sandbox(${name}, 'no') AS again`)[0].again;
  expect(await refuse()).toBe(true);
  expect(await refuse()).toBeNull();
  expect(await run(id)).toMatchObject({ state: "QUEUED", lost: 1 });
});

test("a sandbox does not outlive its run", async () => {
  const hangs = await running();
  await move(hangs.id, "FINISHED");
  const waits = await frozen();
  await move(waits.id, "FINISHED");
  expect(await take()).toEqual([{ name: waits.name, queue: "sandbox-removals" }]);
  await db`UPDATE runs SET finished_at = now() - interval '2 minutes' WHERE id = ${hangs.id}`;
  expect(await take()).toEqual([{ name: hangs.name, queue: "sandbox-removals" }]);
  expect(await take()).toEqual([]);
});

const waitWarm = async (name: string, first = true, of = env) => (await db`SELECT wait_warm(${name}, ${of}, ${first}) #>> '{run,friendlyId}' AS run`)[0].run;
/** A sandbox done with its run, whose runner waits for another. */
async function warm() {
  const { id, name } = await running();
  await move(id, "FINISHED");
  expect(await waitWarm(name)).toBeNull();
  return { id, name };
}

test("a warm sandbox gets the next run at once, and answers the same when asked again", async () => {
  const { name } = await warm();
  const id = await made();
  expect(await waitWarm(name, false)).toBe(id);
  expect(await waitWarm(name)).toBe(id);
  expect(await take()).toEqual([]);
  expect(await run(id)).toMatchObject({ state: "PENDING_EXECUTING", patient: false });
  await move(id, "EXECUTING");
  await move(id, "FINISHED");
  expect(await waitWarm(name)).toBeNull();
});

test("a run the server takes goes to a warm sandbox before a new one", async () => {
  const { name } = await warm();
  const ids = [await made(), await made()];
  const [other, ...none] = await take();
  expect([other!.queue, none]).toEqual(["sandbox-starts", []]);
  expect(other!.name).not.toBe(name);
  expect(ids).toContain(await waitWarm(name, false));
});

test("a warm sandbox takes no run of another machine, deployment or environment, and what it finds gets a new one", async () => {
  const { name } = await warm();
  const id = await made();
  await db`UPDATE runs SET machine = 'large-1x' WHERE id = ${id}`;
  expect(await waitWarm(name, false)).toBeNull();
  expect((await run(id)).state).toBe("PENDING_EXECUTING");
  expect(await take()).toMatchObject([{ queue: "sandbox-starts" }]);
  expect(await waitWarm(name, true, "env_other")).toBeNull();
  await made();
  await db`UPDATE sandboxes SET taken = jsonb_set(taken::jsonb, '{deployment,friendlyId}', '"deployment_old"')::json WHERE name = ${name}`;
  expect(await waitWarm(name, false)).toBeNull();
});

test("a runner that has stopped waiting gets nothing, and its sandbox goes", async () => {
  const { id: before, name } = await warm();
  await db`UPDATE sandboxes SET warm_until = now() - interval '1 second' WHERE name = ${name}`;
  const id = await made();
  expect(await waitWarm(name, false)).toBeNull();
  expect((await run(id)).state).toBe("QUEUED");
  await db`UPDATE runs SET finished_at = now() - interval '2 minutes' WHERE id = ${before}`;
  expect(await take()).toContainEqual({ name, queue: "sandbox-removals" });
});

test("a warm sandbox that dies gives its new run to another", async () => {
  const { name } = await warm();
  const id = await made();
  await waitWarm(name, false);
  await says(name, "exited", { reason: "code 1", started: true });
  expect(await run(id)).toMatchObject({ state: "QUEUED", lost: 1 });
  expect(await take()).toMatchObject([{ queue: "sandbox-starts" }]);
});

test("runners that wait together never get the same run", async () => {
  const boxes: { id: string; name: string }[] = [];
  for (let i = 0; i < 12; i++) boxes.push(await running());
  await Promise.all(boxes.map(({ id }) => move(id, "FINISHED")));
  const names = boxes.map(({ name }) => name);
  await Promise.all(names.map((name) => waitWarm(name)));
  const ids = await Promise.all(Array.from({ length: 8 }, made));
  const got = (await Promise.all([...names.map((name) => waitWarm(name, false)), ...Array.from({ length: 4 }, () => take(3).then(() => null))])).slice(0, 12);
  const last = await Promise.all(names.map((name) => waitWarm(name, false)));
  expect(last.filter(Boolean).toSorted()).toEqual(ids.toSorted());
  expect(got.every((run, i) => run === null || run === last[i])).toBe(true);
});

test("a sandbox that only waits for its next run makes room for one that finds none", async () => {
  const [first, second] = [await running(), await running()];
  for (const { id, name } of [first, second]) {
    await move(id, "FINISHED");
    await waitWarm(name);
  }
  const other = await made();
  await db`UPDATE runs SET machine = 'large-1x' WHERE id = ${other}`;
  const [{ name }] = await take();
  expect(await take()).toEqual([]);
  await db`UPDATE sandboxes SET waits_since = now() - interval '3 seconds' WHERE name = ${name}`;
  expect(await take()).toEqual([{ name: first.name, queue: "sandbox-removals" }]);
  // One leaves for each that waits, and it takes no more runs.
  expect(await take()).toEqual([]);
  const next = await made();
  expect(await waitWarm(first.name, false)).toBeNull();
  expect(await waitWarm(second.name, false)).toBe(next);
  await says(name, "starting");
  await says(first.name, "removed");
  await move(next, "FINISHED");
  await waitWarm(second.name);
  expect(await take()).toEqual([]);
});
