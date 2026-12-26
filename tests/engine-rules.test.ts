// The rules of migrations/0009, tried straight on a database: every move between two states, calls that meet, and workers
// that go silent, which no test from the outside can wait for. And those of migrations/0013, for deployments, 0014, for supervisors, and 0016, for streams.
//   TEST_DATABASE=postgres://postgres@127.0.0.1:5499/postgres bun test tests
import type { SQL } from "bun";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rules } from "./rules.ts";

const STATES = ["RUN_CREATED", "DELAYED", "QUEUED", "PENDING_EXECUTING", "EXECUTING", "EXECUTING_WITH_WAITPOINTS", "SUSPENDED", "PENDING_CANCEL", "FINISHED"];
const MOVES: Record<string, string[]> = {
  RUN_CREATED: ["DELAYED", "QUEUED", "FINISHED"],
  DELAYED: ["DELAYED", "QUEUED", "FINISHED"],
  QUEUED: ["PENDING_EXECUTING", "RUN_CREATED", "FINISHED"],
  PENDING_EXECUTING: ["EXECUTING", "QUEUED", "PENDING_CANCEL", "FINISHED"],
  EXECUTING: ["EXECUTING", "EXECUTING_WITH_WAITPOINTS", "QUEUED", "PENDING_CANCEL", "FINISHED"],
  EXECUTING_WITH_WAITPOINTS: ["EXECUTING_WITH_WAITPOINTS", "EXECUTING", "SUSPENDED", "QUEUED", "PENDING_CANCEL", "FINISHED"],
  SUSPENDED: ["QUEUED", "FINISHED"],
  PENDING_CANCEL: ["FINISHED"],
  FINISHED: [],
};
// How to get a run into each state with moves the rules allow.
const PATHS: Record<string, string[]> = {
  RUN_CREATED: ["QUEUED", "RUN_CREATED"],
  DELAYED: ["DELAYED"],
  QUEUED: ["QUEUED"],
  PENDING_EXECUTING: ["QUEUED", "PENDING_EXECUTING"],
  EXECUTING: ["QUEUED", "PENDING_EXECUTING", "EXECUTING"],
  EXECUTING_WITH_WAITPOINTS: ["QUEUED", "PENDING_EXECUTING", "EXECUTING", "EXECUTING_WITH_WAITPOINTS"],
  SUSPENDED: ["QUEUED", "PENDING_EXECUTING", "EXECUTING", "EXECUTING_WITH_WAITPOINTS", "SUSPENDED"],
  PENDING_CANCEL: ["QUEUED", "PENDING_EXECUTING", "PENDING_CANCEL"],
  FINISHED: ["QUEUED", "FINISHED"],
};

let db: SQL;
let close: () => Promise<void>;
let count = 0;

beforeAll(async () => ({ db, close } = await rules(/^(0007|0008|0009|0010|0011|0013|0014|0015|0016|0020|0023|0025|0032)/)));
afterAll(() => close());

async function environment(type = "PRODUCTION", most = 1000) {
  const id = `env_${++count}`;
  await db`INSERT INTO environments (id, organization_id, project_id, slug, type, api_key_hash, api_key_sealed, max_concurrency)
    VALUES (${id}, 'org', 'p', ${id}, ${type}, ${id}, 'sealed', ${most})`;
  await db`SELECT register_worker(${id}, '{"contentHash": "a", "packageVersion": "4.9.10"}'::jsonb, '[{"id": "a", "filePath": "a.ts", "queue": "task/a", "triggerSource": "STANDARD"}]'::jsonb, '[]'::jsonb)`;
  return id;
}

async function run(env: string, state = "QUEUED", more: { attempt?: number; queue?: string } = {}) {
  const id = `run_${++count}`;
  const [first, ...rest] = PATHS[state]!;
  await db`INSERT INTO runs (id, environment_id, task, execution_status, status, note, payload_type, queue, trigger_function, max_attempts, attempt, ready_at, delayed_until)
    VALUES (${id}, ${env}, 'a', ${first!}, 'FAILED', 'made', 'application/json', ${more.queue ?? "task/a"}, 'trigger', 3, ${more.attempt ?? 0}, now(), now() + interval '1 hour')`;
  for (const next of rest) await move(id, next);
  return id;
}
const move = (id: string, state: string) => db`UPDATE runs SET snapshot_id = DEFAULT, execution_status = ${state}, status = 'FAILED', note = 'moved' WHERE id = ${id}`;
const read = async (id: string) => (await db`SELECT execution_status AS state, status, attempt, error ->> 'code' AS code FROM runs WHERE id = ${id}`)[0];
const silence = (id: string) => db`UPDATE runs SET due_at = now() - interval '1 second' WHERE id = ${id}`;
const tick = () => db`SELECT advance_time(1000)`;

test("a run makes every allowed move and no other", async () => {
  const env = await environment();
  const wrong: string[] = [];
  await Promise.all(
    STATES.flatMap((here) =>
      STATES.map(async (there) => {
        const id = await run(env, here);
        const before = await read(id);
        const moved = await move(id, there).then(() => true, () => false);
        const after = await read(id);
        if (moved !== MOVES[here]!.includes(there)) wrong.push(`${here} to ${there}: ${moved ? "allowed" : "refused"}`);
        if (after.state !== (moved ? there : before.state)) wrong.push(`${here} to ${there} left it ${after.state}`);
        const ids = (await db`SELECT id FROM run_snapshots WHERE run_id = ${id} ORDER BY number`).map((s: { id: string }) => s.id);
        const kept = ids.length;
        if (kept !== PATHS[here]!.length + (moved ? 1 : 0)) wrong.push(`${here} to ${there} kept ${kept} snapshots`);
        // The runner drops a snapshot whose id sorts before the last one it saw.
        if (ids.join() !== ids.toSorted().join()) wrong.push(`${here} to ${there} gave snapshot ids out of order`);
      }),
    ),
  );
  expect(wrong).toEqual([]);
});

test("a state never changes without a snapshot, and an end needs a final status", async () => {
  const id = await run(await environment(), "EXECUTING");
  expect(db`UPDATE runs SET execution_status = 'FINISHED' WHERE id = ${id}`.execute()).rejects.toThrow("without a new snapshot");
  expect(db`UPDATE runs SET snapshot_id = DEFAULT, execution_status = 'FINISHED', status = 'EXECUTING' WHERE id = ${id}`.execute()).rejects.toThrow("cannot end as");
});

test("a silent worker leaves its run with a new try or a final error, in every state", async () => {
  const [production, development] = [await environment(), await environment("DEVELOPMENT")];
  const cases: [string, string, number, object][] = [
    [production, "PENDING_EXECUTING", 0, { state: "QUEUED", status: "QUEUED", code: null }],
    [production, "EXECUTING", 1, { state: "QUEUED", status: "QUEUED", code: null }],
    [production, "EXECUTING", 3, { state: "FINISHED", status: "FAILED", code: "TASK_RUN_STALLED_EXECUTING" }],
    [production, "EXECUTING_WITH_WAITPOINTS", 1, { state: "QUEUED", status: "QUEUED", code: null }],
    [production, "EXECUTING_WITH_WAITPOINTS", 3, { state: "FINISHED", status: "FAILED", code: "TASK_RUN_STALLED_EXECUTING_WITH_WAITPOINTS" }],
    [production, "PENDING_CANCEL", 1, { state: "FINISHED", status: "CANCELED" }],
    [development, "PENDING_EXECUTING", 0, { state: "QUEUED", status: "QUEUED", code: null }],
    [development, "EXECUTING", 1, { state: "FINISHED", status: "CANCELED", code: "TASK_RUN_STALLED_EXECUTING" }],
  ];
  const ids = await Promise.all(cases.map(async ([env, state, attempt]) => {
    const id = await run(env, state, { attempt });
    await silence(id);
    return id;
  }));
  // Two clocks at once do each thing once.
  await Promise.all([tick(), tick(), tick()]);
  for (const [i, [, state, attempt, wanted]] of cases.entries()) expect({ from: state, attempt, ...(await read(ids[i]!)) }).toMatchObject({ from: state, ...wanted });
});

test("a run no worker ever starts is given up after ten tries", async () => {
  const env = await environment();
  const id = await run(env, "PENDING_EXECUTING");
  for (let i = 0; i < 10; i += 1) {
    await silence(id);
    await tick();
    expect((await read(id)).state).toBe("QUEUED");
    await move(id, "PENDING_EXECUTING");
  }
  await silence(id);
  await tick();
  expect(await read(id)).toMatchObject({ state: "FINISHED", status: "SYSTEM_FAILURE", code: "TASK_RUN_DEQUEUED_MAX_RETRIES" });
});

test("a run never sleeps through the end of its child, however the two meet", async () => {
  const env = await environment();
  const pairs = await Promise.all(Array.from({ length: 150 }, async () => [await run(env, "EXECUTING"), await run(env, "EXECUTING")] as const));
  await Promise.all(pairs.map(([parent, child]) => Promise.all([db`SELECT wait_for_run(${parent}, ${child})`, move(child, "FINISHED")])));
  const left = await db`SELECT id FROM runs WHERE environment_id = ${env} AND execution_status = 'EXECUTING_WITH_WAITPOINTS'`;
  expect(left.length).toBe(0);
  const [{ waited }] = await db`SELECT count(*)::int AS waited FROM run_waits w JOIN runs r ON r.id = w.run_id AND r.snapshot_id = w.resumed_in WHERE r.environment_id = ${env}`;
  expect(waited).toBe(150);
});

test("a run never sleeps through the completion of a token, however the two meet", async () => {
  const env = await environment();
  const pairs = await Promise.all(Array.from({ length: 150 }, async () => {
    const [token] = await db`INSERT INTO waitpoints (environment_id, type) VALUES (${env}, 'MANUAL') RETURNING id`;
    return [await run(env, "EXECUTING"), token.id as string] as const;
  }));
  await Promise.all(pairs.map(([id, token]) => Promise.all([db`SELECT block_run(${id}, ${token})`, db`UPDATE waitpoints SET completed_at = now(), output = 'yes' WHERE id = ${token}`])));
  const left = await db`SELECT id FROM runs WHERE environment_id = ${env} AND execution_status <> 'EXECUTING'`;
  expect(left.length).toBe(0);
});

test("what a lost attempt waited for does not hold the next one", async () => {
  const env = await environment();
  const token = async () => (await db`INSERT INTO waitpoints (environment_id, type) VALUES (${env}, 'MANUAL') RETURNING id`)[0].id as string;
  const [id, old, next] = [await run(env, "EXECUTING"), await token(), await token()];
  await db`SELECT block_run(${id}, ${old})`;
  for (const state of ["QUEUED", "PENDING_EXECUTING", "EXECUTING"]) await move(id, state);
  await db`SELECT block_run(${id}, ${next})`;
  await db`UPDATE waitpoints SET completed_at = now(), output = 'yes' WHERE id = ${next}`;
  expect((await read(id)).state).toBe("EXECUTING");
});

test("a batch ends once, with its last run", async () => {
  const env = await environment();
  const parent = await run(env, "EXECUTING");
  const children = await Promise.all(Array.from({ length: 60 }, () => run(env, "EXECUTING")));
  await db`INSERT INTO batches (id, environment_id, run_count, open_count) VALUES ('batch_1', ${env}, 60, 60)`;
  await db`INSERT INTO batch_items (batch_id, index, item, run_id) SELECT 'batch_1', o, '{}', id FROM jsonb_array_elements_text(${children}::jsonb) WITH ORDINALITY AS c (id, o)`;
  await db`SELECT wait_for_batch(${parent}, 'batch_1')`;
  await Promise.all(children.slice(1).map((id) => move(id, "FINISHED")));
  expect((await read(parent)).state).toBe("EXECUTING_WITH_WAITPOINTS");
  await move(children[0]!, "FINISHED");
  expect((await read(parent)).state).toBe("EXECUTING");
  const [batch] = await db`SELECT open_count, status FROM batches WHERE id = 'batch_1'`;
  expect(batch).toEqual({ open_count: 0, status: "COMPLETED" });
});

test("a batch whose items stop coming ends, and its parent goes on with an error", async () => {
  const env = await environment();
  const parent = await run(env, "EXECUTING");
  await db`INSERT INTO batches (id, environment_id, run_count, open_count, created_at) VALUES
    ('late', ${env}, 2, 2, now() - interval '31 minutes'), ('early', ${env}, 2, 2, now() - interval '29 minutes')`;
  await db`INSERT INTO batches (id, environment_id, run_count, open_count, created_at, sealed_at) VALUES ('sealed', ${env}, 2, 2, now() - interval '31 minutes', now())`;
  await db`SELECT wait_for_batch(${parent}, 'late')`;
  await tick();
  expect((await read(parent)).state).toBe("EXECUTING");
  const [waited] = await db`SELECT output, output_is_error AS failed FROM waitpoints WHERE batch_id = 'late'`;
  expect(waited).toEqual({ output: expect.stringContaining("Batch late was never fully created: its 2 items"), failed: true });
  expect([...(await db`SELECT id, status FROM batches WHERE id IN ('late', 'early', 'sealed') ORDER BY id`)]).toEqual([{ id: "early", status: "PENDING" }, { id: "late", status: "ABORTED" }, { id: "sealed", status: "PENDING" }]);
});

test("workers asking together never go over a limit or take a run twice", async () => {
  const env = await environment("PRODUCTION", 12);
  await db`INSERT INTO queues (environment_id, name, type, concurrency_limit) VALUES (${env}, 'narrow', 'NAMED', 3)`;
  await Promise.all(Array.from({ length: 60 }, (_, i) => run(env, "QUEUED", { queue: ["narrow", "wide", "other"][i % 3] })));
  const answers = await Promise.all(Array.from({ length: 12 }, () => db`SELECT take_runs(${env}, 5) AS taken`));
  const ids = answers.flatMap(([{ taken }]) => taken.map((t: { run: { friendlyId: string } }) => t.run.friendlyId));
  // The environment's limit is 12 for one queue, and twice that for all of them.
  expect(ids.length).toBe(24);
  expect(new Set(ids).size).toBe(24);
  const going = await db`SELECT queue, count(*)::int AS n FROM runs WHERE environment_id = ${env} AND execution_status = 'PENDING_EXECUTING' GROUP BY queue`;
  const most: Record<string, number> = { narrow: 3, wide: 12, other: 12 };
  for (const { queue, n } of going) expect(n).toBeLessThanOrEqual(most[queue]!);
});

test("a group takes the runs of its region, and the default one those with none", async () => {
  await db`UPDATE runs SET snapshot_id = DEFAULT, execution_status = 'FINISHED', status = 'FAILED' WHERE execution_status = 'QUEUED'`;
  await db`INSERT INTO worker_groups (id, name, is_default) VALUES ('g_home', 'home', true), ('g_far', 'far', false)`;
  const env = await environment("PRODUCTION", 20);
  const [none, home, far] = await Promise.all([run(env), run(env), run(env)]);
  await db`UPDATE runs SET region = CASE id WHEN ${home} THEN 'home' ELSE 'far' END WHERE id IN (${home}, ${far})`;
  const take = async (group: string | null) => {
    const ids: string[] = [];
    for (;;) {
      const [{ runs }] = await db`SELECT take_deployed_run(${group}) AS runs`;
      if (runs.length === 0) return ids.sort();
      ids.push(runs[0].run.friendlyId);
    }
  };
  expect(await take("g_far")).toEqual([far]);
  expect(await take("g_home")).toEqual([none, home].sort());
  // Sandboxes are no group: they take what the default one would.
  const [after, away] = await Promise.all([run(env), run(env)]);
  await db`UPDATE runs SET region = 'far' WHERE id = ${away}`;
  expect(await take(null)).toEqual([after]);
  expect(await take("g_far")).toEqual([away]);
  await db`DELETE FROM worker_groups`;
});

test("supervisors asking together take every run once, across environments that are full", async () => {
  await db`UPDATE runs SET snapshot_id = DEFAULT, execution_status = 'FINISHED', status = 'FAILED' WHERE execution_status = 'QUEUED'`;
  const environments = await Promise.all(Array.from({ length: 8 }, () => environment("PRODUCTION", 5)));
  const development = await run(await environment("DEVELOPMENT"));
  await Promise.all(environments.flatMap((env) => Array.from({ length: 10 }, () => run(env))));
  const taken: string[] = [];
  await Promise.all(Array.from({ length: 16 }, async () => {
    // One answer may be empty while others hold every environment.
    for (let empty = 0; empty < 5; ) {
      const [{ runs }] = await db`SELECT take_deployed_run(NULL) AS runs`;
      if (runs.length === 0) empty += 1;
      else taken.push(runs[0].run.friendlyId);
    }
  }));
  expect(taken.length).toBe(8 * 5);
  expect(new Set(taken).size).toBe(8 * 5);
  expect((await read(development)).state).toBe("QUEUED");
}, 30_000);

const CHECKPOINT = { type: "KUBERNETES", location: "here" };
const suspend = async (id: string, snapshot: string) => (await db`SELECT suspend_run(${id}, ${snapshot}, ${CHECKPOINT}::json) AS problem`)[0].problem;
const at = async (id: string) => (await db`SELECT snapshot_id FROM runs WHERE id = ${id}`)[0].snapshot_id as string;

test("a run saved while its wait ends goes on, with or without the copy", async () => {
  const env = await environment();
  const pairs = await Promise.all(Array.from({ length: 100 }, async () => {
    const id = await run(env, "EXECUTING");
    const [token] = await db`INSERT INTO waitpoints (environment_id, type) VALUES (${env}, 'MANUAL') RETURNING id`;
    await db`SELECT block_run(${id}, ${token.id})`;
    return [id, token.id as string, await at(id)] as const;
  }));
  const used = await Promise.all(pairs.map(async ([id, token, snapshot]) => {
    const [problem] = await Promise.all([suspend(id, snapshot), db`UPDATE waitpoints SET completed_at = now(), output = 'yes' WHERE id = ${token}`]);
    return [id, problem === null] as const;
  }));
  for (const [id, saved] of used) {
    expect((await read(id)).state).toBe(saved ? "QUEUED" : "EXECUTING");
    if (saved) await move(id, "PENDING_EXECUTING");
    if (saved) expect((await db`SELECT continue_suspended_run(${id}, ${await at(id)}) AS continued`)[0].continued.executionData.completedWaitpoints).toMatchObject([{ output: "yes" }]);
    const [{ checkpoint }] = await db`SELECT checkpoint FROM runs WHERE id = ${id}`;
    expect(checkpoint).toBeNull();
  }
});

test("a run given back again and again is given up, and a lost checkpoint costs an attempt", async () => {
  const env = await environment();
  const back = async (id: string, lost = false) => (await db`SELECT give_back_run(${id}, ${await at(id)}, 'no room', ${lost}) AS goes_on`)[0].goes_on;
  const id = await run(env, "PENDING_EXECUTING");
  for (let i = 0; i < 10; i += 1) {
    expect(await back(id)).toBe(true);
    expect(await back(id)).toBeNull();
    await move(id, "PENDING_EXECUTING");
  }
  // It has no checkpoint to lose.
  expect(await back(id, true)).toBeNull();
  expect(await back(id)).toBe(false);
  expect(await read(id)).toMatchObject({ state: "FINISHED", status: "SYSTEM_FAILURE", code: "TASK_RUN_DEQUEUED_MAX_RETRIES" });

  for (const [attempt, wanted] of [[1, { state: "QUEUED", status: "QUEUED" }], [3, { state: "FINISHED", status: "CRASHED", code: "TASK_RUN_CRASHED" }]] as const) {
    const saved = await run(env, "EXECUTING_WITH_WAITPOINTS", { attempt });
    expect(await suspend(saved, await at(saved))).toBeNull();
    await move(saved, "QUEUED");
    await move(saved, "PENDING_EXECUTING");
    expect(await back(saved, true)).toBe(attempt < 3);
    expect(await read(saved)).toMatchObject(wanted);
  }
});

test("two clocks with the same plan start one run, and an old plan changes nothing", async () => {
  const env = await environment();
  await db`INSERT INTO schedules (id, project_id, type, task, key, cron, description, timezone) VALUES ('sched_1', 'p', 'IMPERATIVE', 'a', 'k', '* * * * *', 'Every minute', 'UTC')`;
  await db`INSERT INTO schedule_instances (id, schedule_id, environment_id, revision, next_at) VALUES ('i', 'sched_1', ${env}, 7, now())`;
  const at = new Date().toISOString();
  const run = { index: 0, task: "a", scheduleId: "sched_1", payload: "{}", payloadType: "application/json", metadataType: "application/json", tags: [], priorityMs: 0, isTest: false };
  const plan = (revision: number) => db`SELECT advance_schedules(${[{ id: "i", revision, environmentId: env, nextAt: at, dueAt: at, lastAt: at, run: { ...run, id: `run_s${++count}` } }]}::jsonb) AS advanced`;
  const answers = await Promise.all(Array.from({ length: 8 }, () => plan(7)));
  expect(answers.reduce((sum, [{ advanced }]) => sum + advanced, 0)).toBe(1);
  // A change of the cron makes a plan of the times before it worthless.
  await db`UPDATE schedules SET cron = '0 * * * *', description = 'Every hour' WHERE id = 'sched_1'`;
  expect((await plan(8))[0].advanced).toBe(0);
  const [{ n }] = await db`SELECT count(*)::int AS n FROM runs WHERE schedule_id = 'sched_1'`;
  expect(n).toBe(1);
});

const DEPLOYMENT_MOVES: Record<string, string[]> = { PENDING: ["INSTALLING"], INSTALLING: ["BUILDING"], BUILDING: ["DEPLOYING"], DEPLOYING: ["DEPLOYED"], DEPLOYED: [], FAILED: [], CANCELED: [], TIMED_OUT: [] };
const ENDS = ["DEPLOYED", "FAILED", "CANCELED", "TIMED_OUT"];
/** An environment nothing was deployed to yet. */
async function empty() {
  const env = await environment();
  await db`DELETE FROM workers WHERE environment_id = ${env}`;
  return env;
}
const start = async (env: string) => (await db`SELECT start_deployment(${env}, 'registry/x', '{"contentHash": "a"}'::jsonb) AS made`)[0].made as { id: string; version: string };
const index = (env: string, id: string, task: string) =>
  db`SELECT index_deployment(${env}, ${id}, '{"contentHash": "a", "packageVersion": "4.9.10"}'::jsonb, ${`[{"id": "${task}", "filePath": "a.ts", "queue": "task/${task}", "triggerSource": "STANDARD"}]`}::text::jsonb, '[]'::jsonb)`;
const finalize = async (env: string, id: string, promote = true) => (await db`SELECT finalize_deployment(${env}, ${id}, NULL, ${promote}) AS problem`)[0].problem;

test("a deployment makes every allowed move and no other", async () => {
  const env = await environment();
  const wrong: string[] = [];
  for (const here of Object.keys(DEPLOYMENT_MOVES))
    for (const there of Object.keys(DEPLOYMENT_MOVES)) {
      const id = `deployment_${++count}`;
      await db`INSERT INTO deployments (id, environment_id, version, status, content_hash, runtime, image_reference) VALUES (${id}, ${env}, ${id}, ${here}, 'a', 'node-24', 'x')`;
      const moved = await db`UPDATE deployments SET status = ${there} WHERE id = ${id}`.then(() => true, () => false);
      if (moved !== (DEPLOYMENT_MOVES[here]!.includes(there) || (!ENDS.includes(here) && ENDS.slice(1).includes(there)))) wrong.push(`${here} to ${there}: ${moved ? "allowed" : "refused"}`);
    }
  expect(wrong).toEqual([]);
});

test("deployments finalized at the same time leave the newest one current, and no run stuck", async () => {
  for (let round = 0; round < 20; round += 1) {
    const env = await empty();
    const waiting = await run(env, "RUN_CREATED");
    const made = await Promise.all(Array.from({ length: 4 }, () => start(env)));
    expect(new Set(made.map(({ version }) => version)).size).toBe(4);
    await Promise.all(made.map(({ id }) => index(env, id, "a")));
    await Promise.all([...made.map(({ id }) => finalize(env, id)), db`SELECT take_runs(${env}, 10)`]);
    const [{ version }] = await db`SELECT w.version FROM environments e JOIN workers w ON w.id = e.current_worker_id WHERE e.id = ${env}`;
    expect(version).toBe(made.map((one) => one.version).toSorted().at(-1));
    expect((await read(waiting)).state).toMatch(/^(QUEUED|PENDING_EXECUTING)$/);
  }
});

test("a run never gets a version whose image is not there yet", async () => {
  const env = await empty();
  const { id, version } = await start(env);
  await index(env, id, "a");
  const locked = await run(env);
  await db`UPDATE runs SET locked_version = ${version} WHERE id = ${locked}`;
  await db`SELECT take_runs(${env}, 10)`;
  expect((await read(locked)).state).toBe("RUN_CREATED");
  // Deployed but not promoted: only the run that asked for it goes on.
  expect(await finalize(env, id, false)).toBeNull();
  expect((await read(locked)).state).toBe("QUEUED");
});

const asks = async (env: string, named: string, more = {}) =>
  (await db`SELECT id FROM start_runs(${env}, NULL, ${JSON.stringify([{ index: 0, id: `run_${++count}`, task: "a", payloadType: "application/json", metadataType: "application/json", tags: [], priorityMs: 0, isTest: false, externalDeploymentId: named, ...more }])}::text::jsonb)`)[0].id as string;
const startAs = async (env: string, named: string) => (await db`SELECT start_deployment(${env}, 'registry/x', ${JSON.stringify({ contentHash: "a", externalId: named })}::text::jsonb) AS made`)[0].made as { id: string; version: string };

test("a run sent while its deployment lands never waits for it", async () => {
  for (let round = 0; round < 25; round += 1) {
    const env = await empty();
    const made = await startAs(env, "x");
    await index(env, made.id, "a");
    const [, ...ids] = await Promise.all([finalize(env, made.id, round % 2 === 0), ...Array.from({ length: 6 }, () => asks(env, "x"))]);
    for (const id of ids) expect((await db`SELECT execution_status AS state, locked_version AS version FROM runs WHERE id = ${id}`)[0]).toMatchObject({ state: "QUEUED", version: made.version });
  }
});

test("a run waits an hour for its deployment, counted from the end of its delay", async () => {
  const env = await environment();
  const waits = async (id: string) => (await db`SELECT round(extract(epoch FROM due_at - created_at) / 60)::int AS minutes FROM runs WHERE id = ${id}`)[0].minutes;
  const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
  const id = await asks(env, "x");
  expect(await waits(id)).toBe(60);
  expect(await waits(await asks(env, "x", { delayedUntil: at(30) }))).toBe(90);
  expect(await waits(await asks(env, "x", { ttl: "5m", ttlSeconds: 300 }))).toBe(5);
  await silence(id);
  await tick();
  expect((await db`SELECT status, note, error ->> 'raw' AS error FROM runs WHERE id = ${id}`)[0]).toMatchObject({
    status: "EXPIRED", note: "Run was expired because no deployment with external id 'x' became available", error: "Run expired because no deployment with external id 'x' became available",
  });
});

test("whoever follows a run learns of every change, however transactions overlap", async () => {
  const env = await environment();
  const ids = await Promise.all(Array.from({ length: 40 }, () => run(env, "EXECUTING")));
  const known = new Map<string, string>();
  let seen: string | null = null;
  let told = 0;
  const look = async () => {
    const [{ cursor, changed }] = await db`SELECT CAST(pg_current_snapshot() AS text) AS cursor, COALESCE((SELECT json_agg(json_build_array(id, metadata)) FROM runs WHERE environment_id = ${env} AND changed_since(changed_in, ${seen})), '[]') AS changed`;
    seen = cursor;
    told += changed.length;
    for (const [id, metadata] of changed) known.set(id, metadata);
  };
  await look();
  let writing = true;
  const writers = Promise.all(ids.map(async (id, i) => {
    for (let n = 0; n < 10; n += 1) await db.begin(async (tx) => {
      await tx`UPDATE runs SET metadata = ${String(n)} WHERE id = ${id}`;
      await tx`SELECT pg_sleep(${((i * 7 + n) % 5) / 1000})`;
    });
  })).then(() => (writing = false));
  while (writing) await look();
  await writers;
  await look();
  expect([...known.values()]).toEqual(ids.map(() => "9"));
  // Each change once at most, and nothing again when nothing happened.
  expect(told).toBeLessThanOrEqual(ids.length * 11);
  const before = told;
  await db`UPDATE runs SET due_at = now() + interval '1 hour' WHERE environment_id = ${env}`;
  await look();
  expect(told).toBe(before);
});

test("a channel is followed for a while after each request, then forgotten", async () => {
  const followed = async () => (await db`SELECT channel FROM followers`).map((f: { channel: string }) => f.channel);
  await Promise.all(["run:a", "run:a", "run:b"].map((channel) => db`SELECT follow(${channel})`));
  await db`UPDATE followers SET until = now() - interval '1 second' WHERE channel = 'run:a'`;
  await tick();
  expect(await followed()).toEqual(["run:b"]);
});

test("a reader of a stream misses no record and sees none twice, with many writers at once", async () => {
  const env = await environment();
  const id = await run(env, "EXECUTING");
  const seen: string[] = [];
  const numbers: number[] = [];
  const written = Promise.all(Array.from({ length: 10 }, async (_, writer) => {
    for (let n = 0; n < 20; n += 1) {
      if (n % 2) await db`SELECT append_to_stream(${env}, ${id}, 'self', 'out', ${`${writer}-${n}`}, NULL)`;
      // A pair in one row, and a commit that takes its time.
      else await db.begin(async (tx) => {
        await tx`SELECT write_stream(${id + '/out'}, ARRAY[${`{"data": "${writer}-${n}"}`}, ${`{"data": "${writer}-${n}b"}`}]::text[])`;
        await Bun.sleep(Math.random() * 3);
      });
    }
  }));
  let last = -1;
  while (seen.length < 300) {
    const [read] = await db`SELECT last::int AS last, event FROM read_stream(${id + '/out'}, ${last}::bigint) WHERE event IS NOT NULL`;
    if (!read) continue;
    for (const record of JSON.parse(read.event).records) seen.push(JSON.parse(record.body).data), numbers.push(record.seq_num);
    last = read.last;
  }
  await written;
  expect(numbers).toEqual(Array.from({ length: 300 }, (_, n) => n));
  expect(new Set(seen).size).toBe(300);
});

test("an upload sent again, whole or from its middle, keeps each line once", async () => {
  const env = await environment();
  const id = await run(env, "EXECUTING");
  const upload = (from: number, places: number[], by = "w1") => db`SELECT (a).status FROM upload_to_stream(${env}, ${id}, 'self', 'out', ${by}, ${String(from)}, ${JSON.stringify(places.map((index) => ({ index, value: { b: from + index, a: 1 } })))}::text::json) a`;
  await upload(0, [0, 1, 2]);
  await upload(0, [0, 1, 2, 3]);
  await Promise.all([upload(3, [0, 1, 2]), upload(3, [0, 1, 2])]);
  await upload(0, [0], "w2");
  const [{ event }] = await db`SELECT event FROM read_stream(${id + '/out'}, -1)`;
  expect(JSON.parse(event).records.map((r: { body: string }) => JSON.parse(r.body))).toEqual(
    [...[0, 1, 2, 3, 4, 5].map((b) => ({ data: { b, a: 1 }, id: `w1-${b}` })), { data: { b: 0, a: 1 }, id: "w2-0" }]);
  expect((await db`SELECT written_by(${id + '/out'}, 'w1')::int AS last`)[0].last).toBe(5);
  expect((await upload(0, [0], "w3"))[0].status).toBe(200);
  expect((await db`SELECT (a).status FROM upload_to_stream(${env}, ${id}, 'self', 'out', 'w', '-1', '[]') a`)[0].status).toBe(400);
});

test("a run never waits past what was sent to it, however the two meet", async () => {
  const env = await environment();
  await Promise.all(Array.from({ length: 60 }, async (_, n) => {
    const id = await run(env, "EXECUTING");
    const wait = db.begin(async (tx) => {
      await tx`INSERT INTO waitpoints (id, environment_id, type) VALUES (${`w_${id}`}, ${env}, 'MANUAL')`;
      if (n % 3) await Bun.sleep(Math.random() * 4);
      await tx`SELECT wait_for_part(${env}, ${id}, 'msg', ${`w_${id}`}, NULL)`;
    });
    await Promise.all([wait, Bun.sleep(Math.random() * 4).then(() => db`SELECT send_to_run(${env}, ${id}, 'msg', '{"data": {"n": 1}}')`)]);
    const [{ output, done }] = await db`SELECT output, completed_at IS NOT NULL AS done FROM waitpoints WHERE id = ${`w_${id}`}`;
    expect({ n, done, output }).toEqual({ n, done: true, output: '{"n": 1}' });
  }));
});

test("runs go on within every limit they hold, whoever asks at the same time", async () => {
  const env = await environment();
  await db`SELECT store_queues(${env}, '[{"name": "limit/all", "type": "NAMED", "totalLimit": 5, "ofTask": true}, {"name": "limit/one", "type": "NAMED", "concurrencyLimit": 1, "ofTask": true}]'::jsonb)`;
  const make = async (n: number, limits: object[], key: string | null = null) => {
    const ids = [];
    for (let i = 0; i < n; i++) {
      const id = await run(env);
      await db`UPDATE runs SET limits = CAST(CAST(${JSON.stringify(limits)} AS text) AS jsonb), concurrency_key = ${key} WHERE id = ${id}`;
      ids.push(id);
    }
    return ids;
  };
  await make(12, [{ queue: "limit/all" }]);
  const [blocked, behind] = [await make(3, [{ queue: "limit/one" }], "k"), await make(2, [], "k")];
  const loose = await make(2, []);
  const take = async () => (await db`SELECT take_runs(${env}, 10) AS taken`)[0].taken.map((one: { run: { friendlyId: string } }) => one.run.friendlyId) as string[];
  const all = (await Promise.all(Array.from({ length: 8 }, take))).flat();
  expect(new Set(all).size).toBe(all.length);
  const [held] = await db`SELECT count(*) FILTER (WHERE limits @> '[{"queue": "limit/all"}]')::int AS every, count(*) FILTER (WHERE limits @> '[{"queue": "limit/one"}]')::int AS one
    FROM runs WHERE id = ANY (string_to_array(${all.join()}, ','))`;
  expect({ ...held }).toEqual({ every: 5, one: 1 });
  // Twelve that wait for their limit do not hold the ones after them; with a key they do.
  expect(loose.every((id) => all.includes(id))).toBe(true);
  expect(all).toContain(blocked[0]!);
  expect(behind.some((id) => all.includes(id))).toBe(false);
});

test("the limits of a run come from its task and from what is asked", async () => {
  const task = [{ queue: "limit/task/a" }, { queue: "limit/n" }];
  const cases: [object | null, string[]][] = [
    [null, ["limit/task/a", "limit/n"]],
    [{ names: [] }, ["limit/task/a"]],
    [{ names: ["b", "n"] }, ["limit/task/a", "limit/b", "limit/n"]],
    [{ keys: { n: "k", c: "z" } }, ["limit/task/a", "limit/n k", "limit/c z"]],
    [{ gates: [{ queue: "limit/task/a" }, { queue: "limit/n", concurrencyKey: "k" }] }, ["limit/task/a", "limit/n k"]],
  ];
  for (const [asked, wanted] of cases) {
    const [{ held }] = await db`SELECT choose_limits(CAST(CAST(${JSON.stringify(task)} AS text) AS jsonb), CAST(CAST(${asked && JSON.stringify(asked)} AS text) AS jsonb)) AS held`;
    expect(held.map((one: { queue: string; concurrencyKey?: string }) => [one.queue, one.concurrencyKey].filter(Boolean).join(" "))).toEqual(wanted);
  }
});
