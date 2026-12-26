// Batches: one call makes the batch, the next ones stream its items as lines of JSON.
import { expect, test } from "bun:test";
import { auth, batch } from "@trigger.dev/sdk";
import { account } from "./target.ts";
import { call as ask, must, newProject, until } from "./worker.ts";

const a = account();
const LINES = "application/x-ndjson";

async function call(method: string, path: string, body?: string | object, type = "application/json") {
  const res = await fetch(new URL(path, a.url), {
    method,
    headers: { authorization: `Bearer ${a.prodKey}`, "content-type": type },
    body: typeof body === "object" ? JSON.stringify(body) : body,
  });
  return { status: res.status, body: await res.json(), headers: res.headers };
}
const lines = (...items: object[]) => items.map((item) => `${JSON.stringify(item)}\n`).join("");
async function create(runCount: number, more: object = {}) {
  const res = await call("POST", "/api/v3/batches", { runCount, ...more });
  expect(res.status).toBe(202);
  return res.body.id as string;
}
const send = async (id: string, text: string, type = LINES) => {
  const { status, body } = await call("POST", `/api/v3/batches/${id}/items`, text, type);
  return { status, body };
};
const read = async (id: string) => (await call("GET", `/api/v2/batches/${id}`)).body;
/** The batch once its runs exist: the official server makes them after it answers. */
async function processed(id: string) {
  for (let i = 0; i < 100; i += 1) {
    const found = await read(id);
    if (found.processingCompletedAt) return found;
    await Bun.sleep(100);
  }
  throw new Error(`batch ${id} was not processed in 10 s`);
}
const run = async (id: string) => (await call("GET", `/api/v3/runs/${id}`)).body;
const TIME = expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);

test("a new batch is empty and pending", async () => {
  const { body, headers } = await call("POST", "/api/v3/batches", { runCount: 2 });
  expect(body).toEqual({ id: expect.stringMatching(/^batch_/), runCount: 2, isCached: false });
  expect(JSON.parse(headers.get("x-trigger-jwt-claims") ?? "")).toEqual({ sub: expect.any(String), pub: true });
  const empty = { id: body.id, status: "PENDING", createdAt: TIME, updatedAt: TIME, runCount: 2, runs: [] };
  expect(await read(body.id)).toEqual({ ...empty, processing: { errors: [] } });
  expect((await call("GET", `/api/v1/batches/${body.id}`)).body).toEqual(empty);
});

test("items may come in several calls, and the last one makes the runs", async () => {
  const id = await create(3);
  const waiting = { id, sealed: false, expectedCount: 3, runCount: 3 };
  expect(await send(id, lines({ index: 0, task: "one", payload: '{"a":1}', options: { payloadType: "application/json" } }))).toEqual({
    status: 200,
    body: { ...waiting, itemsAccepted: 1, itemsDeduplicated: 0, enqueuedCount: 1 },
  });
  expect((await send(id, lines({ index: 0, task: "again" }, { index: 1, task: "two", payload: { b: 2 } }))).body).toEqual({
    ...waiting,
    itemsAccepted: 1,
    itemsDeduplicated: 1,
    enqueuedCount: 2,
  });
  expect((await send(id, "")).body).toEqual({ ...waiting, itemsAccepted: 0, itemsDeduplicated: 0, enqueuedCount: 2 });
  expect((await read(id)).runs).toEqual([]);

  const sealed = { id, sealed: true, runCount: 3, itemsDeduplicated: 0 };
  expect((await send(id, lines({ index: 2, task: "three", options: { tags: ["z"], delay: "1h" } }))).body).toEqual({ ...sealed, itemsAccepted: 1 });
  expect((await send(id, lines({ index: 2, task: "late" }))).body).toEqual({ ...sealed, itemsAccepted: 0 });

  const { runs, processing } = await processed(id);
  expect(processing).toEqual({ completedAt: TIME, errors: [] });
  const [one, two, three] = await Promise.all(runs.map(run));
  expect(one).toMatchObject({ taskIdentifier: "one", payload: { a: 1 }, triggerFunction: "batchTrigger", batchId: id });
  expect(two).toMatchObject({ taskIdentifier: "two", payload: { b: 2 } });
  expect(three).toMatchObject({ taskIdentifier: "three", tags: ["z"], status: "DELAYED" });
  expect((await call("GET", `/api/v1/batches/${id}`)).body).toMatchObject({ successfulRunCount: 3, failedRunCount: 0 });
});

test("two calls at the same time seal the batch once", async () => {
  const id = await create(40);
  const half = (from: number) => lines(...Array.from({ length: 20 }, (_, i) => ({ index: from + i, task: "echo", payload: { i: from + i } })));
  const answers = await Promise.all([send(id, half(0)), send(id, half(20))]);
  expect(answers.map(({ body }) => body.itemsAccepted)).toEqual([20, 20]);
  expect(answers.some(({ body }) => body.sealed)).toBe(true);
  const { runs } = await processed(id);
  expect(new Set(runs).size).toBe(40);
  // The official server lists the runs in the order it made them.
  const some = await Promise.all(runs.slice(0, 20).map(run));
  expect(new Set(some.map((r) => r.payload.i)).size).toBe(20);
});

test("an idempotency key gives the same batch back, for the same tasks", async () => {
  const idempotencyKey = crypto.randomUUID();
  const id = await create(1, { idempotencyKey, taskIdentifiers: ["b", "a"] });
  const again = await call("POST", "/api/v3/batches", { runCount: 1, idempotencyKey, taskIdentifiers: ["a", "b", "a"] });
  expect(again.body).toEqual({ id, runCount: 1, isCached: true });
});

test("an item's idempotency key gives back the run it already made", async () => {
  const options = { idempotencyKey: crypto.randomUUID() };
  const first = await create(1);
  await send(first, lines({ index: 0, task: "echo", options }));
  const { runs } = await processed(first);
  const second = await create(2);
  await send(second, lines({ index: 0, task: "echo", options }, { index: 1, task: "echo" }));
  expect((await processed(second)).runs).toContain(runs[0]);
});

test("an item that cannot start makes a failed run, and the others go on", async () => {
  const id = await create(2);
  const tags = Array.from({ length: 11 }, (_, i) => `t${i}`);
  expect((await send(id, lines({ index: 0, task: "bad", options: { tags } }, { index: 1, task: "good" }))).body.sealed).toBe(true);
  if (process.env.TARGET !== "blok") return; // The official server tries the bad one for 50 s first.
  const runs = await Promise.all((await processed(id)).runs.map(run));
  expect(runs[0]).toMatchObject({ status: "SYSTEM_FAILURE", isFailed: true, error: { message: "trigger.dev internal error (BATCH_ITEM_COULD_NOT_TRIGGER)" } });
  expect(runs[1]).toMatchObject({ taskIdentifier: "good", status: "QUEUED" });
});

test("lines that cannot be items are refused", async () => {
  const id = await create(2);
  expect(await send(id, "{bad\n")).toEqual({ status: 400, body: { error: expect.stringMatching(/line 1\b/i) } });
  expect(await send(id, lines({ index: 0 }))).toEqual({ status: 422, body: { error: expect.stringMatching(/^Invalid item at index 0: /) } });
  expect(await send(id, lines({ index: 2, task: "echo" }))).toEqual({ status: 422, body: { error: "Item index 2 exceeds batch runCount 2" } });
  expect(await send(id, lines({ index: 0, task: "echo" }), "application/json")).toEqual({
    status: 415,
    body: { error: "Content-Type must be application/x-ndjson or application/ndjson" },
  });
  expect(await send("batch_nope", lines({ index: 0, task: "echo" }))).toEqual({ status: 422, body: { error: "Batch batch_nope not found" } });
});

test("a batch of the wrong size, or unknown, is refused", async () => {
  expect((await call("POST", "/api/v3/batches", {})).status).toBe(400);
  expect((await call("POST", "/api/v3/batches", { runCount: 0 })).status).toBe(400);
  const { status, body } = await call("POST", "/api/v3/batches", { runCount: 1001 });
  expect({ status, body }).toEqual({ status: 400, body: { error: "Batch runCount of 1001 exceeds maximum allowed of 1000." } });
  const missing = await call("GET", "/api/v2/batches/batch_nope");
  expect({ status: missing.status, body: missing.body }).toEqual({ status: 404, body: { error: "Not found" } });
});

test("an item over 3 MB makes a failed run, and the others go on", async () => {
  const id = await create(2);
  const text = lines({ index: 0, task: "big", payload: "x".repeat(3_200_000) }, { index: 1, task: "good" });
  expect((await send(id, text)).body).toMatchObject({ sealed: true, itemsAccepted: 2 });
  const runs = await Promise.all((await processed(id)).runs.map(run));
  const big = runs.find((r) => r.taskIdentifier === "big");
  expect(big).toMatchObject({ isFailed: true, error: { message: expect.stringContaining("PAYLOAD_TOO_LARGE") } });
  expect(runs.find((r) => r.taskIdentifier === "good").isFailed).toBe(false);
});

test("a call may bring more than any one body could hold", async () => {
  const id = await create(12);
  const text = lines(...Array.from({ length: 12 }, (_, index) => ({ index, task: "echo", payload: JSON.stringify("y".repeat(2_000_000)), options: { payloadType: "application/json" } })));
  expect((await send(id, text)).body).toMatchObject({ sealed: true, itemsAccepted: 12 });
}, 30_000);

test("older SDKs send the items with the batch", async () => {
  const items = [{ task: "one", payload: '{"a":1}', options: { payloadType: "application/json", tags: ["x"] } }, { task: "two" }];
  for (const version of ["v1", "v2"]) {
    const { status, body } = await call("POST", `/api/${version}/tasks/batch`, { items });
    expect(status).toBe(202);
    expect(body.isCached).toBe(false);
    const { runs } = await until(() => read(body.id), (found) => found.runs?.length === 2);
    if (version === "v1") expect(body.runs).toEqual(items.map(({ task }, i) => ({ id: runs[i], isCached: false, taskIdentifier: task })));
    else expect(body.runCount).toBe(2);
    expect(await run(runs[0])).toMatchObject({ taskIdentifier: "one", payload: '{"a":1}', tags: ["x"], batchId: body.id, triggerFunction: "batchTrigger" });
  }
  const refused = async (body: object) => {
    const res = await call("POST", "/api/v2/tasks/batch", body);
    return { status: res.status, error: res.body.error };
  };
  expect(await refused({ items: [] })).toEqual({ status: 403, error: "Unauthorized. Missing permission: batchTrigger" });
  expect(await refused({ items: Array(501).fill({ task: "a" }) })).toEqual({ status: 400, error: "Batch size of 501 is too large. Maximum allowed batch size is 500." });
  expect(await refused({ items: [{}] })).toMatchObject({ status: 400 });
});

test("an environment that sends too many items is told to wait", async () => {
  const { projectRef, pat } = await newProject("Limits");
  const { apiKey } = await must(ask("GET", `/api/v1/projects/${projectRef}/prod`, pat));
  const make = (runCount: number) => ask("POST", "/api/v3/batches", apiKey, { runCount });
  expect((await make(1000)).status).toBe(202);
  expect((await make(200)).status).toBe(202);
  expect(await make(1000)).toEqual({ status: 429, body: { error: expect.stringMatching(/^Batch rate limit exceeded\. Limit resets at \d{4}-/) } });
});

test("the SDK triggers a batch and reads it back", async () => {
  await auth.withAuth({ baseURL: a.url, accessToken: a.prodKey }, async () => {
    const handle = await batch.trigger(Array.from({ length: 50 }, (_, i) => ({ id: "echo", payload: { i } })));
    expect(handle.runCount).toBe(50);
    await processed(handle.batchId);
    expect((await batch.retrieve(handle.batchId)).runs).toHaveLength(50);
  });
});
