// The rules of migrations/0032 that depend on who comes first, or on days going by.
//   TEST_DATABASE=postgres://postgres@127.0.0.1:5499/postgres bun test tests
import type { SQL } from "bun";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rules } from "./rules.ts";

let db: SQL;
let close: () => Promise<void>;
let count = 0;

beforeAll(async () => ({ db, close } = await rules(/^(0007|0008|0009|0010|0011|0013|0014|0015|0016|0020|0023|0025|0032)/)));
afterAll(() => close());

const task = (id: string) => ({ type: "task", id, taskId: id });
const address = (id: string, targets: object[] = []) => ({ id, source: "custom", targets, verifier: {}, metadata: {}, secretProvisioning: "either" });

/** The code of a new version, with these addresses; null for a CLI that knew no webhooks. */
async function deploy(env: string, addresses: object[] | null) {
  const worker = `worker_${++count}`;
  await db`INSERT INTO workers (id, environment_id, version, content_hash, sdk_version, webhooks) VALUES (${worker}, ${env}, ${worker}, ${worker}, '4.9.10', ${addresses && JSON.stringify(addresses)}::text::json)`;
  await db`INSERT INTO worker_tasks (worker_id, task, file_path, queue) VALUES (${worker}, 'a', 'a.ts', 'task/a')`;
  await db`UPDATE environments SET current_worker_id = ${worker} WHERE id = ${env}`;
  await db`SELECT sync_webhooks(${env}, ${worker})`;
}
async function environment(addresses: object[] = [address("shop", [task("a")])]) {
  const id = `env_${++count}`;
  await db`INSERT INTO environments (id, organization_id, project_id, slug, type, api_key_hash, api_key_sealed, max_concurrency) VALUES (${id}, 'org', 'p', ${id}, 'PRODUCTION', ${id}, 'sealed', 1000)`;
  await deploy(id, addresses);
  return id;
}
const endpoints = async (env: string) => await db`SELECT id, declared_id AS name, is_active(e) AS on, secret_sealed AS secret, previous_sealed AS previous FROM webhook_endpoints e WHERE environment_id = ${env} ORDER BY declared_id`;
const first = async (env: string) => (await endpoints(env))[0];

async function take(endpoint: string, key: string, more: object = {}, tx: SQL = db) {
  const id = `whd_${String(++count).padStart(26, "0")}`;
  const came = { id, key, externalId: key, gate: key, isTest: false, event: { n: 1 }, headers: {}, bodyHash: "", endpoint: { id: endpoint }, targets: [{ id: "a", type: "task", task: "a" }], hadWaiters: false, wanted: [], passing: [], status: 200, accepted: "delivery", ...more };
  const [{ body }] = await tx`SELECT (a).body FROM take_webhook(${endpoint}, ${JSON.stringify(came)}::text::json, NULL) a`;
  return JSON.parse(body).deliveryId as string;
}
const runs = async (env: string) => Number((await db`SELECT count(*) FROM runs WHERE environment_id = ${env}`)[0].count);

async function wait(env: string, more: object = {}) {
  const id = `waitpoint_${++count}`;
  const asked = { paths: ["n"], shape: "n", wanted: "1", tags: [], expiresAt: new Date(Date.now() + 60_000).toISOString(), ...more };
  const [{ status, body }] = await db`SELECT (a).* FROM add_webhook_waiter(${env}, 'shop', ${id}, ${JSON.stringify(asked)}::text::json, 'http://x') a`;
  return { status: status as number, ...JSON.parse(body) };
}
const matching = { wanted: [{ shape: "n", wanted: "1" }], hadWaiters: true, targets: [] };

test("an event that comes many times at once is taken once", async () => {
  const env = await environment();
  const { id } = await first(env);
  const answers = await Promise.all(Array.from({ length: 20 }, () => take(id, "evt_1")));
  expect(new Set(answers).size).toBe(1);
  expect(await runs(env)).toBe(1);
  expect(await db`SELECT id, status FROM webhook_deliveries WHERE endpoint_id = ${id}`).toHaveLength(1);
  // The memory of it lasts hours; its run remembers it longer.
  await db`UPDATE webhook_seen SET expires_at = now() - interval '1 second' WHERE endpoint_id = ${id}`;
  expect(await take(id, "evt_1")).not.toBe(answers[0]!);
  expect(await runs(env)).toBe(1);
});

test("a waiter ends once, by one event or by its cancel", async () => {
  const env = await environment();
  const { id } = await first(env);
  for (let turn = 0; turn < 10; turn++) {
    const waiter = await wait(env);
    const cancel = async () => JSON.parse((await db`SELECT (a).body FROM cancel_webhook_waiter(${env}, ${waiter.id}) a`)[0].body);
    const [one, two, cancelled] = await Promise.all([take(id, `x${turn}`, matching), take(id, `y${turn}`, matching), cancel()]);
    const [{ delivery_id: got }] = await db`SELECT delivery_id FROM webhook_waiters WHERE id = ${waiter.id}`;
    const [{ output_is_error: failed }] = await db`SELECT output_is_error FROM waitpoints WHERE id = ${waiter.id}`;
    expect(cancelled).toEqual(got ? { cancelled: false, reason: "too_late", deliveryId: got } : { cancelled: true });
    expect(Boolean(failed)).toBe(!got);
    if (got) expect([one, two]).toContain(got);
    expect(await db`SELECT id FROM webhook_deliveries WHERE id IN (${one}, ${two}) AND status = 'succeeded'`).toHaveLength(got ? 1 : 0);
  }
});

test("an event ends every wait for its values whose filter it passes", async () => {
  const env = await environment();
  const { id } = await first(env);
  const [any, passing, other, elsewhere, late] = [await wait(env), await wait(env, { filter: "f1" }), await wait(env, { filter: "f2" }), await wait(env, { wanted: "2" }), await wait(env, { expiresAt: new Date(Date.now() - 1).toISOString() })];
  const delivery = await take(id, "evt", { ...matching, passing: ["f1"] });
  const ended = (await db`SELECT id FROM webhook_waiters WHERE delivery_id = ${delivery}`).map((row: { id: string }) => row.id);
  expect(ended.toSorted()).toEqual([any.id, passing.id].toSorted());
  expect([other.id, elsewhere.id, late.id]).not.toContainAnyValues(ended);
});

test("an idempotency key gives the same waiter, and refuses another match", async () => {
  const env = await environment();
  const all = await Promise.all(Array.from({ length: 8 }, () => wait(env, { idempotencyKey: "k" })));
  expect(new Set(all.map(({ id }) => id)).size).toBe(1);
  expect(all.filter(({ isCached }) => !isCached)).toHaveLength(1);
  expect(await wait(env, { idempotencyKey: "k", wanted: "2" })).toMatchObject({ status: 422, code: "invalid_request" });
});

test("an address waits in 25 ways at most", async () => {
  const env = await environment();
  for (let n = 0; n < 25; n++) expect((await wait(env, { shape: `s${n}` })).status).toBe(200);
  expect(await wait(env, { shape: "s25" })).toMatchObject({ status: 422, reason: "shape_limit" });
  expect((await wait(env, { shape: "s3" })).status).toBe(200);
  expect((await wait(env, { shape: "url", paths: [] })).url).toContain("/w/waitpoint_");
});

test("the addresses are those of the newest code", async () => {
  const env = await environment([address("a"), address("b")]);
  const [a, b] = await endpoints(env);
  await db`UPDATE webhook_endpoints SET turned_off_at = now() WHERE id = ${b.id}`;
  await deploy(env, [address("b"), address("c")]);
  expect((await endpoints(env)).map(({ name, on }: { name: string; on: boolean }) => [name, on])).toEqual([["a", false], ["b", false], ["c", true]]);
  await deploy(env, null);
  expect((await endpoints(env)).filter(({ on }: { on: boolean }) => on)).toHaveLength(1);
  // One that comes back keeps its address and its secret.
  await deploy(env, [address("a")]);
  expect(await first(env)).toMatchObject({ id: a.id, on: true });
});

test("the secret before is good only for as long as asked", async () => {
  const env = await environment();
  const { id } = await first(env);
  const set = (sealed: string, mark: string, keep: number) => db`SELECT set_webhook_secret(${env}, 'shop', ${sealed}, ${mark}, ${keep}, NULL)`;
  const good = async () => (await db`SELECT webhook_to_receive(opaque_id, NULL) -> 'sealed' AS sealed FROM webhook_endpoints WHERE id = ${id}`)[0].sealed as string[];
  await set("one", "1", 60);
  expect(await good()).toEqual(["one"]);
  await set("two", "2", 60);
  expect(await good()).toEqual(["two", "one"]);
  // The same one again, sealed anew, leaves the one before it.
  await set("two again", "2", 60);
  expect(await good()).toEqual(["two again", "one"]);
  await db`UPDATE webhook_endpoints SET previous_until = now() WHERE id = ${id}`;
  expect(await good()).toEqual(["two again"]);
  await set("three", "3", 0);
  expect(await good()).toEqual(["three"]);
});

test("a secret a provider sends of itself never replaces one that is there", async () => {
  const env = await environment();
  const { id } = await first(env);
  const capture = async (sealed: string) => (await db`SELECT (a).status FROM take_webhook(${id}, '{"answer":{"status":400,"type":"application/json","body":"{}"}}', ${sealed}) a`)[0].status as number;
  const said = await Promise.all(["x", "y", "z"].map(capture));
  expect(said.toSorted()).toEqual([200, 400, 400]);
  expect((await first(env)).secret).toBe(["x", "y", "z"][said.indexOf(200)]!);
});

test("events are kept for 30 days", async () => {
  const { id } = await first(await environment());
  const [old, young] = [await take(id, "old"), await take(id, "young")];
  await db`UPDATE webhook_deliveries SET created_at = now() - interval '31 days' WHERE id = ${old}`;
  await db`SELECT forget_old_webhooks(100)`;
  expect((await db`SELECT id FROM webhook_deliveries WHERE endpoint_id = ${id}`).map((row: { id: string }) => row.id)).toEqual([young]);
});
