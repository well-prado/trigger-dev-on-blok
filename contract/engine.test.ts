// The life of a run as its worker sees it: what each call may do, and what a late, repeated or missing one changes.
import { expect, test } from "bun:test";
import { TARGET } from "./target.ts";
import { call, must, startWorker, until } from "./worker.ts";

const it = (name: string, body: () => Promise<void>) => test.concurrent(name, body, 40_000);
const ERROR = { type: "BUILT_IN_ERROR", name: "Error", message: "boom", stackTrace: "" };
const failed = (delay?: number) => ({ ok: false, error: ERROR, ...(delay === undefined ? {} : { retry: { timestamp: Date.now() + delay, delay } }) });

it("a run goes from queued to dequeued, executing and completed", async () => {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("a", {}, { n: 1 });
  expect((await w.read(id)).status).toBe("QUEUED");
  const taken = await w.take(id);
  expect(taken).toMatchObject({ snapshot: { executionStatus: "PENDING_EXECUTING" }, backgroundWorker: { version: w.version } });
  expect((await w.read(id)).status).toBe("DEQUEUED");
  const started = await w.start(id, taken.snapshot.friendlyId);
  expect(started).toMatchObject({ status: 200, body: { run: { attemptNumber: 1, status: "EXECUTING" }, snapshot: { executionStatus: "EXECUTING" }, requiresRunToken: true } });
  expect(started.body.execution).toMatchObject({ attempt: { number: 1 }, run: { id, payload: '{"n":1}', maxAttempts: 3, version: w.version }, task: { id: "a" }, queue: { name: "task/a" }, machine: { name: "small-1x" } });
  expect((await w.read(id)).status).toBe("EXECUTING");
  const ended = await w.done(id, started.body.snapshot.friendlyId, { m: 2 });
  expect(ended).toMatchObject({ status: 200, body: { result: { attemptStatus: "RUN_FINISHED", run: { status: "COMPLETED_SUCCESSFULLY" }, snapshot: { executionStatus: "FINISHED" } } } });
  expect(await w.read(id)).toMatchObject({ status: "COMPLETED", output: { m: 2 }, attemptCount: 1 });
});

it("one run is handed out once, and only one of two starts gets it", async () => {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("a");
  const [one, two] = await Promise.all([w.takeAll(), w.takeAll()]);
  expect([...one, ...two].map((t) => t.run.friendlyId)).toEqual([id]);
  const snapshot = [...one, ...two][0]!.snapshot.friendlyId;
  const starts = await Promise.all([w.start(id, snapshot), w.start(id, snapshot), w.start(id, snapshot)]);
  expect(starts.filter(({ status }) => status === 200).length).toBe(1);
  expect((await w.latest(id)).run.attemptNumber).toBe(1);
});

it("a late or repeated end changes nothing", async () => {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("a");
  const first = await w.begin(id);
  expect((await w.end(id, first.snapshot, failed(10))).body.result.attemptStatus).toBe("RETRY_IMMEDIATELY");
  expect((await w.done(id, first.snapshot, "late")).status).toBeGreaterThanOrEqual(400);
  const second = await w.start(id, (await w.latest(id)).snapshot.friendlyId);
  expect(second.body.run.attemptNumber).toBe(2);
  expect((await w.done(id, second.body.snapshot.friendlyId, "right")).status).toBe(200);
  expect((await w.done(id, second.body.snapshot.friendlyId, "again")).status).toBeGreaterThanOrEqual(400);
  expect((await w.start(id, second.body.snapshot.friendlyId)).status).toBeGreaterThanOrEqual(400);
  expect(await w.read(id)).toMatchObject({ status: "COMPLETED", output: "right", attemptCount: 2 });
});

it("a long delay between attempts gives the process back", async () => {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("a");
  const { snapshot } = await w.begin(id);
  expect((await w.end(id, snapshot, failed(60_000))).body.result.attemptStatus).toBe("RETRY_QUEUED");
  expect((await w.latest(id)).snapshot.executionStatus).toBe("QUEUED");
  expect((await w.read(id)).status).toBe("QUEUED");
  expect(await w.takeAll()).toEqual([]);
});

it("a run out of attempts fails with its last error", async () => {
  const w = await startWorker([{ id: "a", retry: { maxAttempts: 2 } }]);
  const id = await w.trigger("a");
  const { snapshot } = await w.begin(id);
  await w.end(id, snapshot, failed(1));
  const { body } = await w.start(id, (await w.latest(id)).snapshot.friendlyId);
  expect((await w.end(id, body.snapshot.friendlyId, failed(1))).body.result).toMatchObject({ attemptStatus: "RUN_FINISHED", run: { status: "COMPLETED_WITH_ERRORS" } });
  expect(await w.read(id)).toMatchObject({ status: "FAILED", error: { name: "Error", message: "boom" }, attemptCount: 2 });
});

it("a process killed for memory crashes the run", async () => {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("a");
  const { snapshot } = await w.begin(id);
  await w.end(id, snapshot, { ok: false, error: { type: "INTERNAL_ERROR", code: "TASK_PROCESS_OOM_KILLED" } });
  expect((await w.read(id)).status).toBe("CRASHED");
});

it("a canceled run stays canceled, and its worker is told to stop", async () => {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("a");
  await w.begin(id);
  await w.call("POST", `/api/v2/runs/${id}/cancel`);
  expect((await w.read(id)).status).toBe("CANCELED");
  const { snapshot } = await w.latest(id);
  expect(snapshot.executionStatus).toBe("PENDING_CANCEL");
  expect((await w.end(id, snapshot.friendlyId, { ok: false, error: { type: "INTERNAL_ERROR", code: "TASK_RUN_CANCELLED" } })).status).toBe(200);
  expect((await w.latest(id)).snapshot.executionStatus).toBe("FINISHED");
  expect((await w.read(id)).status).toBe("CANCELED");
});

it("a canceled run takes its children with it", async () => {
  const w = await startWorker([{ id: "parent" }, { id: "child" }]);
  const parent = await w.trigger("parent");
  await w.begin(parent);
  const child = await w.trigger("child", { parentRunId: parent });
  await w.call("POST", `/api/v2/runs/${parent}/cancel`);
  await w.end(parent, (await w.latest(parent)).snapshot.friendlyId, { ok: false, error: { type: "INTERNAL_ERROR", code: "TASK_RUN_CANCELLED" } });
  expect((await w.until(() => w.read(child), (run) => run.isCompleted)).status).toBe("CANCELED");
});

it("closing the CLI ends its runs at once", async () => {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("a");
  await w.begin(id);
  expect(await w.call("POST", "/engine/v1/dev/disconnect", { runFriendlyIds: [id] })).toEqual({ status: 200, body: { cancelled: 1 } });
  expect((await w.latest(id)).snapshot.executionStatus).toBe("FINISHED");
  expect((await w.read(id)).status).toBe("CANCELED");
});

it("a run waits for code that has its task", async () => {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("later");
  expect(await w.takeAll()).toEqual([]);
  await w.until(() => w.read(id), (run) => run.status === "PENDING_VERSION");
  await w.register([{ id: "a" }, { id: "later" }]);
  await w.done(id, (await w.begin(id)).snapshot, "came");
  expect(await w.read(id)).toMatchObject({ status: "COMPLETED", output: "came" });
});

it("the same code is the same version, and new code the next one", async () => {
  const w = await startWorker([]);
  const one = await w.register([{ id: "a" }], "one");
  expect(one.version).toMatch(/^\d{8}\.1$/);
  expect(await w.register([{ id: "a" }], "one")).toMatchObject({ id: one.id, version: one.version });
  expect((await w.register([{ id: "a" }], "two")).version).toBe(one.version.replace(/1$/, "2"));
});

it("a queue holds back what is over its limit, for each concurrency key", async () => {
  const w = await startWorker([{ id: "a", queue: { name: "narrow", concurrencyLimit: 1 } }]);
  const ids = [await w.trigger("a", { concurrencyKey: "x" }), await w.trigger("a", { concurrencyKey: "x" }), await w.trigger("a", { concurrencyKey: "y" })];
  const taken = (await w.takeAll()).map((t) => t.run.friendlyId);
  expect(taken.toSorted()).toEqual([ids[0]!, ids[2]!].toSorted());
  const first = await w.latest(ids[0]!);
  const { body } = await w.start(ids[0]!, first.snapshot.friendlyId);
  await w.done(ids[0]!, body.snapshot.friendlyId);
  expect((await w.take(ids[1]!)).run.friendlyId).toBe(ids[1]!);
});

it("priority goes before the time of the trigger", async () => {
  const w = await startWorker([{ id: "a", queue: { name: "narrow", concurrencyLimit: 1 } }]);
  const first = await w.trigger("a");
  const { snapshot } = await w.begin(first);
  const [low, high] = [await w.trigger("a"), await w.trigger("a", { priority: 60 })];
  await w.done(first, snapshot);
  expect((await w.take(high)).run.friendlyId).toBe(high);
  expect((await w.read(low)).status).toBe("QUEUED");
});

it("a run nobody takes in time expires", async () => {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("a", { ttl: "1s" });
  expect((await w.until(() => w.read(id), (run) => run.status === "EXPIRED")).startedAt).toBeUndefined();
  expect(await w.takeAll()).toEqual([]);
});

it("a parent waits for its child and gets what it gave", async () => {
  const w = await startWorker([{ id: "parent" }, { id: "child" }]);
  const parent = await w.trigger("parent");
  await w.begin(parent);
  const child = await w.trigger("child", { parentRunId: parent, resumeParentOnCompletion: true });
  expect((await w.latest(parent)).snapshot.executionStatus).toBe("EXECUTING_WITH_WAITPOINTS");
  await w.done(child, (await w.begin(child)).snapshot, "hello");
  const execution = await w.until(() => w.latest(parent), (e) => e.snapshot.executionStatus === "EXECUTING");
  expect(execution.completedWaitpoints).toMatchObject([{ type: "RUN", completedByTaskRun: { friendlyId: child }, output: '"hello"', outputIsError: false }]);
  // The next wait starts afresh.
  await w.done(parent, execution.snapshot.friendlyId);
  expect((await w.latest(parent)).completedWaitpoints).toEqual([]);
});

it("a parent waiting for a run that already ended goes on at once", async () => {
  const w = await startWorker([{ id: "parent" }, { id: "child" }]);
  const child = await w.trigger("child", { idempotencyKey: "same" });
  await w.done(child, (await w.begin(child)).snapshot, "old");
  const parent = await w.trigger("parent");
  await w.begin(parent);
  expect(await w.trigger("child", { idempotencyKey: "same", parentRunId: parent, resumeParentOnCompletion: true })).toBe(child);
  const execution = await w.until(() => w.latest(parent), (e) => e.completedWaitpoints.length === 1);
  expect(execution).toMatchObject({ snapshot: { executionStatus: "EXECUTING" }, completedWaitpoints: [{ output: '"old"' }] });
});

it("a token completed before the wait does not hold the run", async () => {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("a");
  await w.begin(id);
  const token = (await w.call("POST", "/api/v1/waitpoints/tokens", { timeout: "1m" })).body;
  await w.call("POST", `/api/v1/waitpoints/tokens/${token.id}/complete`, { data: { yes: true } });
  expect((await w.call("POST", `/engine/v1/runs/${id}/waitpoints/tokens/${token.id}/wait`)).body).toEqual({ success: true });
  const execution = await w.until(() => w.latest(id), (e) => e.completedWaitpoints.length === 1);
  expect(execution).toMatchObject({ snapshot: { executionStatus: "EXECUTING" }, completedWaitpoints: [{ friendlyId: token.id, type: "MANUAL", output: '{"yes":true}' }] });
});

it("a token can be completed from its own URL, with no key", async () => {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("a");
  await w.begin(id);
  const token = (await w.call("POST", "/api/v1/waitpoints/tokens", {})).body;
  await w.call("POST", `/engine/v1/runs/${id}/waitpoints/tokens/${token.id}/wait`);
  expect((await w.latest(id)).snapshot.executionStatus).toBe("EXECUTING_WITH_WAITPOINTS");
  const post = (url: string) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: '{"from":"outside"}' });
  expect((await post(`${token.url.slice(0, -4)}0000`)).status).toBeGreaterThanOrEqual(400);
  expect((await post(token.url)).status).toBe(200);
  const execution = await w.until(() => w.latest(id), (e) => e.snapshot.executionStatus === "EXECUTING");
  expect(execution.completedWaitpoints).toMatchObject([{ output: '{"from":"outside"}' }]);
});

it("the code of a run works with its token instead of the secret key", async () => {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("a");
  const { envVars } = await w.begin(id);
  expect(envVars.TRIGGER_SECRET_KEY).toBeUndefined();
  const read = (token: string) => fetch(new URL(`/api/v3/runs/${id}`, envVars.TRIGGER_API_URL), { headers: { authorization: `Bearer ${token}` } });
  expect((await read(envVars.TRIGGER_RUN_TOKEN)).status).toBe(200);
  expect((await read(`${envVars.TRIGGER_RUN_TOKEN.slice(0, -4)}AAAA`)).status).toBe(401);
});

it("a client that names no version of the API gets the names of before it", async () => {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("a");
  const seen = async (path: string) => {
    const [old, now] = await Promise.all([undefined, "2025-07-16"].map(async (version) => {
      const res = await fetch(new URL(path, TARGET.url), { headers: { authorization: `Bearer ${w.key}`, ...(version && { "x-trigger-api-version": version }) } });
      const body = (await res.json()) as any;
      return Array.isArray(body) ? body[0].value.status : (({ status, isExecuting, isQueued }) => ({ status, isExecuting, isQueued }))(body.data?.[0] ?? body);
    }));
    return { old, now };
  };
  const same = (status: string, isQueued: boolean, isExecuting: boolean) => ({ status, isQueued, isExecuting });
  expect(await seen(`/api/v3/runs/${id}`)).toEqual({ old: same("QUEUED", true, false), now: same("QUEUED", true, false) });
  await w.take(id);
  const taken = { old: same("EXECUTING", false, true), now: same("DEQUEUED", false, true) };
  expect(await seen(`/api/v3/runs/${id}`)).toEqual(taken);
  expect(await until(() => seen("/api/v1/runs"), ({ now }) => now.status === "DEQUEUED")).toEqual(taken);
  expect(await seen(`/realtime/v1/runs/${id}?offset=-1`)).toEqual({ old: "EXECUTING", now: "DEQUEUED" });
});

it("a key the SDK hashed is shown as its caller wrote it, but not in a list", async () => {
  const w = await startWorker([{ id: "echo" }]);
  const id = await w.trigger("echo", { idempotencyKey: "hash", idempotencyKeyOptions: { key: "order 7", scope: "run" } });
  const run = await must(call("GET", `/api/v3/runs/${id}`, w.key));
  const { execution } = await w.begin(id);
  const list = await must(call("GET", "/api/v1/runs", w.key));
  expect([run.idempotencyKey, list.data[0].idempotencyKey, execution.run.idempotencyKey, execution.run.idempotencyKeyScope]).toEqual(["order 7", "hash", "order 7", "run"]);
});

it("what a run says of itself at its very end is kept, and its parent's too", async () => {
  const w = await startWorker([{ id: "a" }, { id: "b" }]);
  const parent = await w.trigger("a");
  await w.begin(parent);
  const child = await w.trigger("b", { parentRunId: parent });
  const { snapshot } = await w.begin(child);
  const set = (value: string) => [{ type: "set", key: "said", value }];
  // As the SDK writes it.
  const flushedMetadata = { data: JSON.stringify({ json: { operations: set("child"), parentOperations: set("parent"), rootOperations: [{ type: "increment", key: "done", value: 1 }] } }), dataType: "application/super+json" };
  await must(w.call("POST", `/engine/v1/dev/runs/${child}/snapshots/${snapshot}/attempts/complete`, { completion: { id: child, ok: true, output: "1", outputType: "application/json", flushedMetadata } }));
  expect((await w.read(child)).metadata).toEqual({ said: "child" });
  // The official server gathers what goes to other runs for a moment.
  expect((await until(() => w.read(parent), (run) => run.metadata?.done === 1 && run.metadata.said)).metadata).toEqual({ said: "parent", done: 1 });
});

it("a text with a NUL, or half of a pair, does no harm in a payload, and a tag with one is refused", async () => {
  const w = await startWorker([{ id: "a" }]);
  const payload = { text: "a\u0000b", deep: [{ half: "\ud83d" }], plain: "\\u0000" };
  const text = JSON.stringify({ json: payload }); // As the SDK sends both.
  const id = await w.trigger("a", { metadata: text, metadataType: "application/super+json", payloadType: "application/super+json" }, text);
  const run = await w.read(id);
  // Half of a pair may come back as the sign for a lost character.
  const whole = (value: unknown) => JSON.parse(JSON.stringify(value).replaceAll("\\ud83d", "\ufffd"));
  expect([whole(run.payload), whole(run.metadata)]).toEqual([whole(payload), whole(payload)]);
  expect((await until(() => must(w.call("GET", "/api/v1/runs")), ({ data }) => data.length > 0)).data.map((run: { id: string }) => run.id)).toEqual([id]);
  for (const options of [{ tags: ["a\u0000"] }, { concurrencyKey: "a\u0000" }]) expect((await w.call("POST", "/api/v1/tasks/a/trigger", { payload: {}, options })).status).toBe(400);
});
