// The rules of migrations/0023 that depend on who comes first, or on days going by.
//   TEST_DATABASE=postgres://postgres@127.0.0.1:5499/postgres bun test tests
import type { SQL } from "bun";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { prepare } from "../nodes/v1/runs/options/options.mjs";
import { rules } from "./rules.ts";

let db: SQL;
let close: () => Promise<void>;
let count = 0;

beforeAll(async () => ({ db, close } = await rules(/^(0007|0008|0009|0010|0011|0013|0014|0015|0016|0017|0020|0023|0025|0032)/)));
afterAll(() => close());

const pause = () => Bun.sleep(Math.random() * 4);

async function environment() {
  const id = `env_${++count}`;
  await db`INSERT INTO environments (id, organization_id, project_id, slug, type, api_key_hash, api_key_sealed, max_concurrency) VALUES (${id}, 'org', 'p', ${id}, 'PRODUCTION', ${id}, 'sealed', 1000)`;
  await deploy(id, "20260101.1");
  return id;
}
/** The code of a version, now the newest. */
async function deploy(env: string, version: string) {
  const worker = `worker_${++count}`;
  await db`INSERT INTO workers (id, environment_id, version, content_hash, sdk_version) VALUES (${worker}, ${env}, ${version}, ${version}, '4.9.10')`;
  await db`INSERT INTO worker_tasks (worker_id, task, file_path, queue, trigger_source) VALUES (${worker}, 'chat', 'a.ts', 'task/chat', 'AGENT')`;
  await db`UPDATE environments SET current_worker_id = ${worker} WHERE id = ${env}`;
}
async function open(env: string, name: string, config: object = {}) {
  const [{ body }] = await db`SELECT (a).body FROM open_session(json_populate_record(NULL::sessions, ${JSON.stringify({
    id: `session_${++count}`, environment_id: env, external_id: name, type: "chat", task: "chat", trigger_config: { basePayload: { chatId: name }, ...config }, run_options: prepare({ options: {} }, Date.now()), tags: [],
  })}::text::json), 'token') a`;
  return JSON.parse(body) as { id: string; runId: string; isCached: boolean };
}
const say = async (env: string, name: string, n = 0, tx: SQL = db) => (await tx`SELECT (a).status, (a).body, left_run FROM (SELECT (r).answered AS a, (r).left_run FROM append_to_session(${env}, ${name}, 'in', '', ${JSON.stringify({ kind: "message", payload: { n } })}, ${`part-${n}`}, false) r) x`)[0];
const answers = (env: string, name: string, upTo: number, consumed = upTo) =>
  db`SELECT write_s2_records(${env}, ${`session:out::${name}`}, 'raw', ${JSON.stringify([{ headers: [["trigger-control", "turn-complete"], ["session-in-event-id", String(upTo)], ["session-in-consumed-id", String(consumed)]] }])}::text::json)`;
const runs = async (session: string) => (await db`SELECT run_id FROM session_runs WHERE session_id = ${session} ORDER BY created_at`).map((row: { run_id: string }) => row.run_id) as string[];
const current = async (session: string) => (await db`SELECT current_run_id AS id FROM sessions WHERE id = ${session}`)[0].id as string;
/** A worker takes a run and works on it. */
async function begin(id: string) {
  await db`UPDATE runs SET snapshot_id = DEFAULT, execution_status = 'PENDING_EXECUTING', status = 'DEQUEUED', note = 'taken', worker_id = (SELECT current_worker_id FROM environments WHERE id = environment_id) WHERE id = ${id}`;
  await db`UPDATE runs SET snapshot_id = DEFAULT, execution_status = 'EXECUTING', status = 'EXECUTING', note = 'started' WHERE id = ${id}`;
}
const end = (id: string, status = "COMPLETED") => db`UPDATE runs SET snapshot_id = DEFAULT, execution_status = 'FINISHED', status = ${status}, note = 'ended' WHERE id = ${id}`;

test("many who open a session at once make one, with one run", async () => {
  const env = await environment();
  const all = await Promise.all(Array.from({ length: 30 }, () => open(env, "c")));
  expect(new Set(all.map((s) => s.id)).size).toBe(1);
  expect(new Set(all.map((s) => s.runId)).size).toBe(1);
  expect(all.filter((s) => !s.isCached)).toHaveLength(1);
  expect(await runs(all[0]!.id)).toHaveLength(1);
});

test("many who write to a session whose run ended start one run, and each record is kept once", async () => {
  const env = await environment();
  const s = await open(env, "c");
  await begin(s.runId);
  await end(s.runId);
  const said = await Promise.all(Array.from({ length: 40 }, (_, n) => say(env, "c", n % 20)));
  expect(said.every((one) => one.status === 200)).toBe(true);
  expect(said.map((one) => JSON.parse(one.body).seq).filter((seq) => seq !== undefined).toSorted((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, n) => n));
  expect(await runs(s.id)).toHaveLength(2);
});

test("a message is never left unread, however it meets the end of the run", async () => {
  const env = await environment();
  await Promise.all(Array.from({ length: 60 }, async (_, n) => {
    const s = await open(env, `c${n}`);
    await begin(s.runId);
    await Promise.all([pause().then(() => say(env, `c${n}`)), pause().then(() => end(s.runId))]);
    // Whoever came last started the run that reads it, and only one of them.
    expect({ n, runs: await runs(s.id) }).toEqual({ n, runs: [s.runId, expect.any(String)] });
  }));
});

test("a session is handed over once, however many ask, and not taken from the run that has it", async () => {
  const env = await environment();
  const s = await open(env, "c");
  await begin(s.runId);
  const all = await Promise.all(Array.from({ length: 20 }, async () => JSON.parse((await db`SELECT (a).body FROM hand_session_over(${env}, 'c', ${s.runId}, 'x', NULL, NULL) a`)[0].body)));
  expect(all.filter((one) => one.swapped)).toHaveLength(1);
  expect(new Set(all.map((one) => one.runId)).size).toBe(1);
  // The end of the old one changes nothing for the session.
  await say(env, "c");
  await end(s.runId);
  expect(await runs(s.id)).toHaveLength(2);
});

test("a run never waits past what was sent to its session, however the two meet", async () => {
  const env = await environment();
  await Promise.all(Array.from({ length: 60 }, async (_, n) => {
    const s = await open(env, `c${n}`);
    const id = `w_${s.id}`;
    const wait = db.begin(async (tx) => {
      await tx`INSERT INTO waitpoints (id, environment_id, type) VALUES (${id}, ${env}, 'MANUAL')`;
      if (n % 3) await pause();
      expect((await tx`SELECT wait_for_session(${env}, ${s.runId}, ${n % 2 ? s.id : `c${n}`}, 'in', ${id}, NULL, ${n % 4 === 0}) AS problem`)[0].problem).toBeNull();
    });
    await Promise.all([wait, pause().then(() => say(env, `c${n}`))]);
    const [{ output }] = await db`SELECT output FROM waitpoints WHERE id = ${id}`;
    expect({ n, output }).toEqual({ n, output: `${n % 4 === 0 ? '{"seqNum":0,"id":"part-0"}\n' : ""}{"kind":"message","payload":{"n":0}}` });
  }));
});

test("a run that failed is followed by another only when it had answered", async () => {
  const env = await environment();
  const goesOn = async (status: string, before: (name: string, s: { id: string; runId: string }) => Promise<unknown>) => {
    const name = `c${++count}`;
    const s = await open(env, name);
    await begin(s.runId);
    await before(name, s);
    await end(s.runId, status);
    return (await current(s.id)) !== s.runId;
  };
  const two = async (name: string) => {
    await say(env, name, 0);
    await answers(env, name, 0);
    await say(env, name, 1);
  };
  expect(await goesOn("COMPLETED", two)).toBe(true);
  expect(await goesOn("CRASHED", two)).toBe(true);
  expect(await goesOn("CANCELED", two)).toBe(false);
  expect(await goesOn("CRASHED", (name) => say(env, name))).toBe(false);
  expect(await goesOn("COMPLETED", async () => {})).toBe(false);
  // What it said was deleted: whether it answered cannot be known.
  expect(await goesOn("COMPLETED", async (name) => {
    await two(name);
    await db`DELETE FROM stream_records WHERE stream_id = ${`session:${env}:out::${name}`}`;
  })).toBe(false);
  // It stopped in the middle of a reply so that another goes on with it.
  expect(await goesOn("COMPLETED", (name) => db`SELECT write_s2_records(${env}, ${`session:out::${name}`}, 'raw', ${JSON.stringify([{ headers: [["trigger-control", "turn-handover"], ["turn-handover-steps", "2"]] }])}::text::json)`)).toBe(true);
  // No threshold asked for it, so it is told as a plain move.
  expect(plain(await db`SELECT reason, handover FROM session_runs ORDER BY created_at DESC LIMIT 1`)).toEqual([{ reason: "manual", handover: null }]);
  // It stopped to go on in another deployment, which the session is held to from then on.
  expect(await goesOn("COMPLETED", (name) => db`SELECT write_s2_records(${env}, ${`session:out::${name}`}, 'raw', ${JSON.stringify([{ headers: [["trigger-control", "turn-handover"], ["turn-handover-upgrade", "next"]] }])}::text::json)`)).toBe(true);
  expect(plain(await db`SELECT n.reason, s.trigger_config ->> 'externalDeploymentId' AS named FROM session_runs n JOIN sessions s ON s.id = n.session_id ORDER BY n.created_at DESC LIMIT 1`)).toEqual([{ reason: "upgrade", named: "next" }]);
  // A session that ended has no more runs.
  expect(await goesOn("COMPLETED", async (name) => {
    await two(name);
    await db`SELECT close_session(${env}, ${name}, NULL, '')`;
  })).toBe(false);
});
const plain = (rows: object[]) => rows.map((row) => ({ ...row }));

test("a session leaves an old version when it has nothing to do, and its next message waits for that run to stop", async () => {
  const env = await environment();
  const later = (name: string) => db`UPDATE stream_records SET written_at = now() - interval '11 seconds' WHERE stream_id = ${`session:${env}:out::${name}`}`;
  const [idle, busy, waits, pinned] = [await open(env, "idle"), await open(env, "busy"), await open(env, "waits"), await open(env, "pinned", { lockToVersion: "20260101.1" })];
  for (const s of [idle, busy, waits, pinned]) await begin(s.runId);
  for (const name of ["idle", "busy", "waits", "pinned"]) await say(env, name);
  for (const name of ["idle", "pinned"]) await answers(env, name, 0);
  await Promise.all(["idle", "pinned"].map(later));
  await db`INSERT INTO waitpoints (id, environment_id, type) VALUES ('w_move', ${env}, 'MANUAL')`;
  await db`SELECT wait_for_session(${env}, ${waits.runId}, 'waits', 'in', 'w_move', 0, false)`;
  await db`INSERT INTO run_waits (run_id, waitpoint_id) VALUES (${waits.runId}, 'w_move')`;

  // Nothing says so yet.
  await deploy(env, "20260201.1");
  expect((await say(env, "idle", 1)).left_run).toBeNull();
  await answers(env, "idle", 1);
  await later("idle");
  await db`INSERT INTO skew_thresholds (environment_id, version, set_by) VALUES (${env}, '20260201.1', 'user')`;
  expect(await say(env, "busy", 1)).toMatchObject({ status: 200, left_run: null });
  for (const [name, s] of [["idle", idle], ["waits", waits], ["pinned", pinned]] as const) {
    // It is not written yet: the old run could answer it too.
    expect(await say(env, name, 2)).toMatchObject({ status: null, left_run: s.runId });
    const next = await current(s.id);
    expect(next).not.toBe(s.runId);
    expect((await db`SELECT execution_status AS state FROM runs WHERE id = ${s.runId}`)[0].state).toBe("PENDING_CANCEL");
    await end(s.runId, "CANCELED");
    expect((await say(env, name, 2)).status).toBe(200);
    expect(await current(s.id)).toBe(next);
  }
  expect(await current(busy.id)).toBe(busy.runId);
});

test("records of a session are kept for 28 days, and their numbers for good", async () => {
  const env = await environment();
  await open(env, "c");
  for (const n of [0, 1, 2]) await say(env, "c", n);
  const stream = `session:${env}:in::c`;
  await db`UPDATE stream_records SET written_at = now() - interval '29 days' WHERE stream_id = ${stream} AND first < 2`;
  await db`UPDATE streams SET written_at = now() - interval '29 days' WHERE id = ${stream}`;
  await db`SELECT advance_time(1000)`;
  expect(plain(await db`SELECT number::integer AS number FROM records_after(${stream}, -1)`)).toEqual([{ number: 2 }]);
  expect(JSON.parse((await say(env, "c", 3)).body).seq).toBe(3);
});
