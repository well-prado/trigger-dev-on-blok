// The runs API on its own: no worker is connected, so a run stays queued until a call moves it.
import { expect, test } from "bun:test";
import { account } from "./target.ts";

const a = account();

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(new URL(path, a.url), {
    method,
    headers: { authorization: `Bearer ${a.prodKey}`, ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json(), headers: res.headers };
}
async function trigger(body: unknown, headers?: Record<string, string>): Promise<string> {
  const res = await call("POST", "/api/v1/tasks/echo/trigger", body, headers);
  expect(res.status).toBe(200);
  return res.body.id;
}
const read = async (id: string) => (await call("GET", `/api/v3/runs/${id}`)).body;
const TIME = expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);

const queued = {
  id: expect.stringMatching(/^run_/),
  taskIdentifier: "echo",
  createdAt: TIME,
  updatedAt: TIME,
  costInCents: 0,
  baseCostInCents: 0,
  durationMs: 0,
  isTest: false,
  depth: 0,
  tags: [],
  status: "QUEUED",
  isQueued: true,
  isExecuting: false,
  isCompleted: false,
  isFailed: false,
  isSuccess: false,
  isCancelled: false,
  isWaiting: false,
  triggerFunction: "trigger",
  region: expect.any(String),
  attemptCount: 0,
  attempts: [],
  relatedRuns: { children: [] },
};

test("a triggered run reads back in full", async () => {
  const id = await trigger({ payload: { a: 1 }, options: { tags: ["x", "y"], metadata: { m: 1 }, ttl: "1h", maxAttempts: 2, concurrencyKey: "ck" } });
  expect(await read(id)).toEqual({ ...queued, id, payload: { a: 1 }, metadata: { m: 1 }, tags: ["x", "y"], ttl: "1h" });
});

test("a call without options, or without a body, makes a run", async () => {
  expect(await read(await trigger({ payload: {} }))).toEqual({ ...queued, payload: {} });
  expect(await read(await trigger({}))).toEqual(queued);
});

test("a payload reads back as its type says", async () => {
  expect((await read(await trigger({ payload: "hi", options: { payloadType: "text/plain" } }))).payload).toBe("hi");
  expect((await read(await trigger({ payload: '"s"', options: { payloadType: "application/json" } }))).payload).toBe('"s"');
  const rich = JSON.stringify({ json: { at: "2026-01-01T00:00:00.000Z" }, meta: { values: { at: ["Date"] } } });
  expect((await read(await trigger({ payload: rich, options: { payloadType: "application/super+json" } }))).payload).toEqual({ at: "2026-01-01T00:00:00.000Z" });
});

test("a call names what its token may read", async () => {
  const res = await call("POST", "/api/v1/tasks/echo/trigger", { payload: 1 });
  expect(JSON.parse(res.headers.get("x-trigger-jwt-claims") ?? "null")).toEqual({
    sub: expect.any(String),
    pub: true,
    scopes: [`read:runs:${res.body.id}`, `write:inputStreams:${res.body.id}`],
  });
});

test("one idempotency key makes one run, also for calls at the same time", async () => {
  const key = crypto.randomUUID();
  const all = await Promise.all(Array.from({ length: 10 }, () => call("POST", "/api/v1/tasks/echo/trigger", { payload: 1, options: { idempotencyKey: key } })));
  expect(new Set(all.map((r) => r.body.id)).size).toBe(1);
  expect(all.filter((r) => !r.body.isCached).length).toBe(1);
  const other = await call("POST", "/api/v1/tasks/another/trigger", { payload: 1, options: { idempotencyKey: key } });
  expect(other.body.isCached).toBe(false);
});

test("an expired idempotency key makes a new run", async () => {
  const options = { idempotencyKey: crypto.randomUUID(), idempotencyKeyTTL: "1s" };
  const first = await trigger({ options });
  await Bun.sleep(1_100);
  expect(await trigger({ options })).not.toBe(first);
});

test("a delayed run waits, and its start can move", async () => {
  const id = await trigger({ options: { delay: "1h" } });
  const before = await read(id);
  expect(before).toEqual({ ...queued, status: "DELAYED", delayedUntil: TIME });
  const { status, body } = await call("POST", `/api/v1/runs/${id}/reschedule`, { delay: "2h" });
  expect(status).toBe(200);
  expect(Date.parse(body.delayedUntil) - Date.parse(before.delayedUntil)).toBeWithin(3_590_000, 3_610_000);
});

test("a delay that means nothing is no delay", async () => {
  expect((await read(await trigger({ options: { delay: "banana" } }))).status).toBe("QUEUED");
});

test("too many tags are refused", async () => {
  const res = await call("POST", "/api/v1/tasks/echo/trigger", { options: { tags: Array.from({ length: 11 }, (_, i) => `t${i}`) } });
  expect(res).toMatchObject({ status: 422, body: { error: "Runs can only have 10 tags, you're trying to set 11." } });
});

test("a canceled run stays canceled and keeps its idempotency key", async () => {
  const options = { idempotencyKey: crypto.randomUUID() };
  const id = await trigger({ options });
  expect((await call("POST", `/api/v2/runs/${id}/cancel`)).body).toEqual({ id });
  const run = await read(id);
  expect(run).toMatchObject({ status: "CANCELED", isCompleted: true, isFailed: true, isCancelled: true, isQueued: false, error: { message: "Canceled by user" } });
  expect(run.finishedAt).toBeUndefined();
  expect((await call("POST", `/api/v2/runs/${id}/cancel`)).status).toBe(200);
  expect(await trigger({ options })).toBe(id);
});

test("a replay is a new run with the same payload and tags", async () => {
  const id = await trigger({ payload: { a: 1 }, options: { tags: ["x"] } });
  const { status, body } = await call("POST", `/api/v1/runs/${id}/replay`);
  expect(status).toBe(200);
  expect(body.id).not.toBe(id);
  expect(await read(body.id)).toEqual({ ...queued, id: body.id, payload: { a: 1 }, tags: ["x"] });
});

test("tags and metadata change on a run that exists", async () => {
  const id = await trigger({});
  expect((await call("POST", `/api/v1/runs/${id}/tags`, { tags: ["new"] })).body).toEqual({ message: "Successfully set 1 new tags." });
  expect((await call("POST", `/api/v1/runs/${id}/tags`, { tags: ["new"] })).body).toEqual({ message: "No new tags to add" });
  expect((await call("PUT", `/api/v1/runs/${id}/metadata`, { metadata: { z: 2 } })).body).toEqual({ metadata: { z: 2 } });
  expect(await read(id)).toMatchObject({ tags: ["new"], metadata: { z: 2 } });
});

test("a run of another environment does not exist here", async () => {
  const id = await trigger({});
  const res = await fetch(new URL(`/api/v3/runs/${id}`, a.url), { headers: { authorization: `Bearer ${a.devKey}` } });
  expect(res.status).toBe(404);
  expect((await call("POST", `/api/v2/runs/run_nope/cancel`)).status).toBe(404);
  expect((await call("POST", `/api/v1/runs/run_nope/replay`)).status).toBe(404);
});
