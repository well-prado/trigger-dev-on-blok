// Triggers with one debounce key keep one delayed run, and a trigger is refused for what cannot be done.
import { expect, test } from "bun:test";
import { call, must, startWorker } from "./worker.ts";

type Worker = Awaited<ReturnType<typeof startWorker>>;
const seconds = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 1000);
const send = (w: Worker, task: string, options: object, payload: unknown = {}) => call("POST", `/api/v1/tasks/${task}/trigger`, w.key, { payload, options });
const listed = async (w: Worker) => ((await must(call("GET", "/api/v1/runs?page[size]=100", w.key))).data as { id: string }[]).map((run) => run.id);

test("triggers with one key push one run back, which keeps the first data", async () => {
  const w = await startWorker([{ id: "one" }, { id: "two" }]);
  const debounce = { key: "user", delay: "20s" };
  const first = await send(w, "one", { debounce, tags: ["a"] }, { n: 1 });
  expect([first.status, first.body.isCached]).toEqual([200, false]);
  const before = await w.read(first.body.id);
  expect(before.status).toBe("DELAYED");
  expect(seconds(before.createdAt, before.delayedUntil)).toBeWithin(18, 22);
  await Bun.sleep(2_500);
  const second = await send(w, "one", { debounce, tags: ["b"] }, { n: 2 });
  expect([second.body.id, second.body.isCached]).toEqual([first.body.id, false]);
  const after = await w.read(first.body.id);
  expect(seconds(before.delayedUntil, after.delayedUntil)).toBeWithin(1, 5);
  expect([after.payload, after.tags]).toEqual([{ n: 1 }, ["a"]]);
  // A shorter delay does not bring it forward.
  await send(w, "one", { debounce: { key: "user", delay: "2s" } });
  expect((await w.read(first.body.id)).delayedUntil).toBe(after.delayedUntil);
  // The key belongs to the task, and another key is another run.
  const others = [await w.trigger("two", { debounce }), await w.trigger("one", { debounce: { key: "other", delay: "20s" } })];
  expect(new Set([first.body.id, ...others]).size).toBe(3);
}, 30_000);

test("in trailing mode the last data is the one that runs", async () => {
  const w = await startWorker([{ id: "one" }]);
  const debounce = { key: "k", delay: "3s", mode: "trailing" };
  const id = await w.trigger("one", { debounce, tags: ["a"], metadata: { from: 1 }, maxAttempts: 2, machine: "small-1x" }, { n: 1 });
  expect(await w.trigger("one", { debounce, tags: ["b", "c"], metadata: { from: 2 }, maxAttempts: 5, machine: "medium-1x" }, { n: 2 })).toBe(id);
  const run = await w.read(id);
  expect([run.payload, run.tags, run.metadata]).toEqual([{ n: 2 }, ["b", "c"], { from: 2 }]);
  const { snapshot, execution } = await w.begin(id);
  expect([execution.run.payload, execution.run.maxAttempts, execution.machine.name]).toEqual(['{"n":2}', 5, "medium-1x"]);
  await must(w.done(id, snapshot));
  // Once it runs, the key goes to a new run.
  expect(await w.trigger("one", { debounce })).not.toBe(id);
}, 40_000);

test("a run is not pushed past the longest delay", async () => {
  const w = await startWorker([{ id: "one" }]);
  const debounce = { key: "k", delay: "8s", maxDelay: "10s" };
  const first = await w.trigger("one", { debounce });
  await Bun.sleep(1_000);
  expect(await w.trigger("one", { debounce })).toBe(first);
  await Bun.sleep(3_000);
  const second = await w.trigger("one", { debounce });
  expect(second).not.toBe(first);
  // The one before goes when it was due, and the key stays with the new one.
  expect(await w.trigger("one", { debounce })).toBe(second);
  expect((await w.read(first)).status).toBe("DELAYED");
}, 30_000);

test("twenty calls at once make one run", async () => {
  const w = await startWorker([{ id: "one" }]);
  const answers = await Promise.all(Array.from({ length: 20 }, (_, n) => send(w, "one", { debounce: { key: "k", delay: "30s" } }, { n })));
  expect(answers.map(({ status }) => status)).toEqual(Array(20).fill(200));
  expect(new Set(answers.map(({ body }) => body.id)).size).toBe(1);
}, 30_000);

test("a batch holds its keys too", async () => {
  const w = await startWorker([{ id: "one" }]);
  const debounce = { key: "k", delay: "30s" };
  const items = [1, 2, 3].map((n) => ({ task: "one", payload: { n }, options: { debounce } }));
  const batch = await must(call("POST", "/api/v2/tasks/batch", w.key, { items }));
  await w.until(() => call("GET", `/api/v1/batches/${batch.id}`, w.key), ({ body }) => body.runCount === 3 && body.status !== "PENDING", 10_000).catch(() => null);
  const runs = await w.until(() => listed(w), (ids) => ids.length > 0);
  await Bun.sleep(1_000);
  expect((await listed(w)).length).toBe(1);
  expect(await w.trigger("one", { debounce })).toBe(runs[0]!);
}, 30_000);

test("an idempotency key comes before a debounce key", async () => {
  const w = await startWorker([{ id: "one" }]);
  const debounce = { key: "k", delay: "30s" };
  const first = await w.trigger("one", { debounce, idempotencyKey: "same" });
  const again = await send(w, "one", { debounce: { key: "other", delay: "30s" }, idempotencyKey: "same" });
  expect([again.body.id, again.body.isCached]).toEqual([first, true]);
  expect((await send(w, "one", { debounce })).body.id).toBe(first);
}, 30_000);

test("a parent that waits for a debounced run goes on when it ends", async () => {
  const w = await startWorker([{ id: "parent" }, { id: "child" }]);
  const debounce = { key: "k", delay: "15s" };
  const child = await w.trigger("child", { debounce });
  const parent = await w.trigger("parent");
  await w.begin(parent);
  const waited = await w.trigger("child", { debounce, parentRunId: parent, resumeParentOnCompletion: true });
  expect(waited).toBe(child);
  const { snapshot } = await w.begin(child, 25_000);
  await must(w.done(child, snapshot, "ok"));
  const latest = await w.until(() => w.latest(parent), (e) => e.completedWaitpoints.length > 0);
  expect(latest.completedWaitpoints[0].output).toBe('"ok"');
}, 60_000);

test("what cannot be done is refused with its reason", async () => {
  const w = await startWorker([{ id: "one", queue: { name: "mine" } }]);
  const parent = await w.trigger("one");
  const { snapshot } = await w.begin(parent);
  await must(w.done(parent, snapshot));
  const said = async (options: object, task = "one") => {
    const { status, body } = await send(w, task, options);
    const text = JSON.stringify(body?.error ?? null).replaceAll(w.version, "VERSION");
    return status === 200 ? 200 : [status, text];
  };
  const d = (debounce: object) => said({ debounce });
  expect({
    noDelay: (await d({ key: "k" }))[0 as never],
    longKey: (await d({ key: "k".repeat(513), delay: "5s" }))[0 as never],
    badDelay: await d({ key: "k", delay: "soon" }),
    shortDelay: await d({ key: "k", delay: "0s" }),
    badMax: await d({ key: "k", delay: "5s", maxDelay: "later" }),
    noRoom: await d({ key: "k", delay: "5s", maxDelay: "5s" }),
    noVersion: await said({ lockToVersion: "20200101.1" }),
    itsVersion: await said({ lockToVersion: w.version }),
    itsQueue: await said({ lockToVersion: w.version, queue: { name: "mine" } }),
    noQueue: await said({ lockToVersion: w.version, queue: { name: "nothing" } }),
    noTask: await said({ lockToVersion: w.version }, "nothing"),
    endedParent: await said({ parentRunId: parent, resumeParentOnCompletion: true }),
    endedParentNotWaited: await said({ parentRunId: parent }),
  }).toMatchSnapshot();
}, 30_000);
