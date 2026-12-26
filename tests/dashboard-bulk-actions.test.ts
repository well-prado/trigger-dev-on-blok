// The rules of migrations/0112, tried straight on a database: what the panel of the runs page asks for is what is done.
//   TEST_DATABASE=postgres://postgres@127.0.0.1:5499/postgres bun test tests
import type { SQL } from "bun";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rules } from "./rules.ts";

let db: SQL;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ db, close } = await rules(/\.sql$/));
  await db.unsafe(`INSERT INTO blok_auth_users (id, email, password_hash, adapter, created_at) VALUES ('ana', 'ana@example.com', '', 'sql', '2026-01-01T00:00:00Z');
    INSERT INTO organization_members (id, organization_id, user_id, role) VALUES ('m', 'org', 'ana', 'ADMIN');
    INSERT INTO worker_groups (id, name) VALUES ('g1', 'us') ON CONFLICT DO NOTHING`);
  for (const [id, type] of [["prod", "PRODUCTION"], ["stg", "STAGING"]] as const) {
    await db`INSERT INTO environments (id, organization_id, project_id, slug, type, api_key_hash, api_key_sealed, max_concurrency) VALUES (${id}, 'org', 'p', ${id}, ${type}, ${id}, 'sealed', 1000)`;
    for (const version of ["20260101.1", "20260101.2"]) await db`INSERT INTO workers (id, environment_id, version, content_hash, sdk_version, ready) VALUES (${`${id}-${version}`}, ${id}, ${version}, ${version}, '4.9.10', true)`;
    await db`UPDATE environments SET current_worker_id = ${`${id}-20260101.2`} WHERE id = ${id}`;
  }
}, 60_000);
afterAll(() => close());

let made = 0;
/** Runs of a task named after the test, so that its filters find only those. */
async function some(task: string, many: number, more: Record<string, string> = {}) {
  const ids = Array.from({ length: many }, () => `run_${String(++made).padStart(6, "0")}`);
  for (const id of ids) {
    const run = { id, environment_id: "prod", task, execution_status: "QUEUED", status: "QUEUED", note: "made", payload: "{}", payload_type: "application/json", queue: `task/${task}`, trigger_function: "trigger", max_attempts: 3, locked_version: "20260101.1", ...more };
    await db`INSERT INTO runs ${db({ ...run, ready_at: new Date() })}`;
  }
  return ids;
}
const start = async (action: string, asked: object, settings: object = {}) =>
  (await db`SELECT * FROM start_bulk_action('prod', ${action}, NULL, NULL, jsonb_build_object('asked', frozen_filters(${asked}::jsonb)), 'ana', ${settings}::jsonb)`)[0];
const finish = async (id: string) => {
  while ((await db`SELECT move_bulk_action(${id}, 2) AS more`)[0].more);
  return (await db`SELECT status, total, succeeded, failed FROM bulk_actions WHERE id = ${id}`)[0];
};
const replays = async (id: string) => await db`SELECT environment_id AS env, replayed_from AS from, locked_version AS version, queue FROM runs WHERE bulk_actions = ARRAY[${id}] ORDER BY replayed_from`;

test("the filters of the page find the same runs for the list and for the action", async () => {
  const ids = await some("filters", 5);
  await db`UPDATE runs SET snapshot_id = DEFAULT, execution_status = 'FINISHED', status = 'FAILED', error = '{"type": "Error", "message": "no"}' WHERE id = ${ids[0]!}`;
  const [{ error }] = await db`SELECT error_fingerprint AS error FROM runs WHERE id = ${ids[0]!}`;
  await db`UPDATE runs SET root_id = ${ids[0]!} WHERE id = ${ids[1]!}`;
  for (const [asked, count] of [[{ tasks: "filters" }, 5], [{ tasks: ["filters"], rootOnly: "true" }, 4], [{ tasks: "filters", errorId: `error_${error}` }, 1], [{ runId: ids.slice(2) }, 3], [{ tasks: "filters", statuses: "COMPLETED_SUCCESSFULLY" }, 0], [{ tasks: "filters", statuses: "PENDING", period: "1h" }, 4]] as const) {
    const { id } = await start("cancel", asked);
    expect((await db`SELECT total FROM bulk_actions WHERE id = ${id}`)[0].total).toBe(count);
    expect((await db`SELECT CAST(count(*) AS integer) AS n FROM runs_asked('prod', ${asked}::jsonb)`)[0].n).toBe(count);
  }
});

test("runs made after it was asked for are left alone", async () => {
  await some("later", 3);
  const { id } = await start("cancel", { tasks: "later" });
  await Bun.sleep(5);
  const [after] = await some("later", 1);
  expect(await finish(id)).toEqual({ status: "COMPLETED", total: 3, succeeded: 3, failed: 0 });
  expect((await db`SELECT status FROM runs WHERE id = ${after!}`)[0].status).toBe("QUEUED");
});

test("a replay is held to the version asked for", async () => {
  const [run] = await some("versions", 1);
  for (const [version, held] of [["latest", null], ["original", "20260101.1"], ["20260101.2", "20260101.2"]] as const) {
    const { id } = await start("replay", { runId: run }, { version });
    await finish(id);
    expect(await replays(id)).toEqual([{ env: "prod", from: run, version: held, queue: "task/versions" }]);
  }
  expect((await start("replay", { runId: run }, { version: "20990101.1" })).message).toBe("Version 20990101.1 was not found in that environment");
});

test("a replay goes to another environment, but not with a file that was not copied", async () => {
  const [plain] = await some("moves", 1, { queue: "only-in-prod" });
  const [file] = await some("moves", 1, { payload_type: "application/store", payload: "env/prod/x.json" });
  const { id } = await start("replay", { tasks: "moves" }, { into: "stg" });
  expect(await finish(id)).toEqual({ status: "COMPLETED", total: 2, succeeded: 1, failed: 1 });
  expect(await replays(id)).toEqual([{ env: "stg", from: plain, version: null, queue: "task/moves" }]);
  expect(await db`SELECT run_id, reason FROM bulk_action_failures WHERE bulk_action_id = ${id}`).toEqual([{ run_id: file, reason: "The run's payload couldn't be copied to that environment" }]);
  expect((await start("replay", { tasks: "moves" }, { into: "elsewhere" })).problem).toBe("environment");
  expect((await start("replay", { tasks: "moves" }, { into: "stg", version: "original" })).problem).toBe("version");
});

test("a replay into another environment takes the files copied for it", async () => {
  const [kept, gone] = await some("files", 2, { payload_type: "application/store", payload: "env/prod/deep/x.json" });
  await some("files", 1, { payload_type: "application/store", payload: "env/other/x.json" });
  const { id } = await start("replay", { tasks: "files" }, { into: "stg" });
  const files = await db`SELECT * FROM bulk_action_files(${id}, 10)`;
  expect(files).toHaveLength(2);
  expect(files.find((f: { id: string }) => f.id === kept)).toEqual({ id: kept, from: "packets/env/prod/deep/x.json", to: `packets/env/stg/replays/${id}/${kept}/x.json` });
  await db`SELECT move_bulk_action(${id}, 10, ARRAY[${kept}])`;
  expect(await db`SELECT payload, payload_type, replayed_from FROM runs WHERE ${id} = ANY (bulk_actions)`).toEqual([{ payload: `env/stg/replays/${id}/${kept}/x.json`, payload_type: "application/store", replayed_from: kept }]);
  expect((await db`SELECT run_id FROM bulk_action_failures WHERE bulk_action_id = ${id}`).map((f: { run_id: string }) => f.run_id)).toContain(gone);
  const same = await start("replay", { tasks: "files" });
  expect(await db`SELECT * FROM bulk_action_files(${same.id}, 10)`).toEqual([]);
});

test("a filter nobody can read is refused, not left out", async () => {
  const unread = async (asked: object) => (await db`SELECT unread_filter(${asked}::jsonb) AS said`)[0].said;
  expect(await unread({ statuses: ["PENDING", "failed"], machines: "micro", period: "all", from: "1766600000000" })).toBeNull();
  expect(await unread({ statuses: "nope", period: "soon", from: "yesterday" })).toBe('Fix or remove the ignored filter first: Status "nope" isn\'t a run status; Period "soon" isn\'t a time period; From "yesterday" isn\'t a date');
});

test("what it did nothing with is split in two, and each keeps 1,000 rows", async () => {
  const { id } = await start("cancel", { tasks: "nobody" });
  const split = async (failed: number, over: number, others: number) => {
    await db`DELETE FROM bulk_action_failures`;
    await db`INSERT INTO bulk_action_failures SELECT ${id}, 'over' || n, 'Already finished' FROM generate_series(1, ${over}) n UNION ALL SELECT ${id}, 'other' || n, 'No' FROM generate_series(1, ${others}) n`;
    await db`UPDATE bulk_actions SET failed = ${failed} WHERE id = ${id}`;
    const [s] = await db`SELECT CAST(s."alreadyFinished" AS integer) AS over, CAST(s.unclassified AS integer) AS unknown, s.capped FROM bulk_actions b, bulk_action_failures_split(b) s WHERE b.id = ${id}`;
    return [s.over, s.unknown, s.capped];
  };
  expect(await split(5, 3, 2)).toEqual([3, 0, false]);
  expect(await split(5000, 1000, 2)).toEqual([4998, 0, true]);
  expect(await split(5000, 3, 1000)).toEqual([3, 0, true]);
  expect(await split(5000, 1000, 1000)).toEqual([1000, 3000, true]);
});
