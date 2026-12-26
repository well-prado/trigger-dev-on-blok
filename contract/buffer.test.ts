// Buffered tasks: each call adds an item to an open window, and the window runs once with all of them.
import { expect, test } from "bun:test";
import { deployer } from "./deployer.ts";
import { recorded } from "./recorded.ts";
import { account } from "./target.ts";
import { call, must, startWorker, until } from "./worker.ts";

type Worker = Awaited<ReturnType<typeof startWorker>>;
type Item = { payload?: unknown; options?: object };
const it = (name: string, body: () => Promise<void>, ms = 60_000) => test.concurrent(name, body, ms);
const record = recorded("buffer");
const window = (maxItems = 3, maxDelay = "15m") => ({ triggerSource: "buffer", buffer: { maxItems, maxDelay } });
const add = (w: Worker, task: string, items: Item[]) => w.call("POST", `/api/v1/tasks/${task}/buffer`, { items });
const put = async (w: Worker, task: string, items: Item[]) => expect(await add(w, task, items)).toEqual({ status: 202, body: null });
const n = (value: unknown, options?: object) => ({ payload: { n: value }, options });

/** The next runs handed out, by what they hold: windows of different keys close in any order. */
async function windows(w: Worker, count: number, withinMs = 20_000) {
  const ids: string[] = [];
  await until(async () => ids.push(...(await w.takeAll()).map(({ run }) => run.friendlyId)), () => ids.length >= count, withinMs);
  const runs = await Promise.all(ids.map((id) => w.read(id)));
  return runs.toSorted((a, b) => (JSON.stringify(a.payload) < JSON.stringify(b.payload) ? -1 : 1));
}
const held = ({ payload, buffer }: any) => [payload.map((item: any) => item.n), buffer.closeReason, buffer.bufferKey ?? null];

it("what cannot be buffered is refused, and says why", async () => {
  const w = await startWorker([{ id: "many", ...window() }, { id: "one" }, { id: "slow", ...window(3, "20m") }]);
  const long = "x".repeat(128 * 1024);
  const cases: Record<string, [string, unknown]> = {
    "no such task": ["nothing", { items: [n(1)] }],
    "a task with no window": ["one", { items: [n(1)] }],
    "a window that stays open for too long": ["slow", { items: [n(1)] }],
    "options of a run": ["many", { items: [n(1, { delay: "1m", queue: { name: "q" }, metadata: { a: 1 } })] }],
    "options of a run, on the second item": ["many", { items: [n(1), n(2, { priority: 1 })] }],
    "too many tags": ["many", { items: [n(1, { tags: Array.from({ length: 11 }, (_, i) => `t${i}`) })] }],
    "an item too long": ["many", { items: [{ payload: long }] }],
    "an item too long, after another": ["many", { items: [n(1), { payload: long }] }],
    "a stored item": ["many", { items: [{ payload: "a/b", options: { payloadType: "application/store" } }] }],
  };
  const said: Record<string, unknown> = {};
  for (const [name, [task, body]] of Object.entries(cases)) said[name] = await w.call("POST", `/api/v1/tasks/${task}/buffer`, body);
  record("refusals", said);
  // Each server says in its own words what is wrong with the shape of a body.
  for (const body of [{ items: [] }, {}, { items: [n(1, { bufferKey: "k".repeat(129) })] }, { items: [n(1, { bufferKey: "" })] }, { items: Array.from({ length: 1001 }, () => n(1)) }]) {
    expect((await w.call("POST", "/api/v1/tasks/many/buffer", body)).status).toBe(400);
  }
  const { token } = await must(call("POST", `/api/v1/projects/${w.projectRef}/dev/jwt`, account().pat, { claims: { scopes: ["trigger:tasks:many", "write:tasks"] } }));
  record("a public token", await call("POST", "/api/v1/tasks/many/buffer", token, { items: [n(1)] }));
  expect(await w.takeAll()).toEqual([]);
});

it("a window runs once it has all its items, with what they carried", async () => {
  const w = await startWorker([{ id: "many", ...window() }]);
  const before = Date.now();
  await put(w, "many", [n(1, { tags: ["a", "b"] }), { payload: "text", options: { payloadType: "text/plain", tags: "a" } }]);
  expect(await w.takeAll()).toEqual([]);
  await put(w, "many", [{ payload: '{"json":{"at":"2026-01-01T00:00:00.000Z"},"meta":{"values":{"at":["Date"]}}}', options: { payloadType: "application/super+json", tags: ["c", " "] } }, n(4)]);
  const [taken] = await until(() => w.takeAll(), (all) => all.length === 1);
  const id = taken!.run.friendlyId;
  const run = await w.read(id);
  const { firstItemAt, closedAt, ...buffer } = run.buffer;
  expect([Date.parse(firstItemAt) >= before - 1000, Date.parse(closedAt) >= Date.parse(firstItemAt)]).toEqual([true, true]);
  record("a full window", { payload: run.payload, tags: run.tags.toSorted(), buffer, taskIdentifier: run.taskIdentifier, isTest: run.isTest, ttl: run.ttl ?? null, triggerFunction: run.triggerFunction, hasKey: typeof run.idempotencyKey });
  const { taskKind, triggerSource, rootTriggerSource, triggerAction, buffer: noted } = (taken as any).run.annotations;
  record("what the worker is told", { taskKind, triggerSource, rootTriggerSource, triggerAction, items: noted.itemCount, reason: noted.closeReason, most: noted.maxItems, delay: noted.maxDelayMs });
  const { execution } = await must(w.start(id, taken!.snapshot.friendlyId));
  record("the payload the code gets", { payload: execution.run.payload, payloadType: execution.run.payloadType });
  const listed = await until(async () => (await must(w.call("GET", "/api/v1/runs"))).data, (runs) => runs.length === 1, 30_000);
  record("in the list", { taskKind: listed[0].taskKind, buffer: listed[0].buffer ?? null });
});

it("a window with room left runs when its time is over", async () => {
  const w = await startWorker([{ id: "many", ...window(100, "2s") }]);
  const before = Date.now();
  await put(w, "many", [n(1)]);
  await put(w, "many", [n(2)]);
  const [run] = await windows(w, 1);
  expect(Date.now() - before).toBeGreaterThan(1_900);
  expect(held(run)).toEqual([[1, 2], "time", null]);
  // The next item opens another.
  await put(w, "many", [n(3)]);
  expect(held((await windows(w, 1))[0])).toEqual([[3], "time", null]);
});

it("items with different keys never share a window", async () => {
  const w = await startWorker([{ id: "many", ...window(2) }]);
  await put(w, "many", [n(1, { bufferKey: "a" }), n(2, { bufferKey: "b" }), n(3), n(4, { bufferKey: "b" }), n(5, { bufferKey: "a" }), n(6), n(7, { bufferKey: "a" })]);
  expect((await windows(w, 3)).map(held)).toEqual([[[1, 5], "count", "a"], [[2, 4], "count", "b"], [[3, 6], "count", null]]);
});

it("many items at once keep their order, and each window its number", async () => {
  const w = await startWorker([{ id: "many", ...window(100) }]);
  await put(w, "many", Array.from({ length: 250 }, (_, i) => n(i)));
  await put(w, "many", Array.from({ length: 50 }, (_, i) => n(250 + i)));
  const runs = (await windows(w, 3)).toSorted((a, b) => a.payload[0].n - b.payload[0].n);
  expect(runs.flatMap(({ payload }) => payload.map((item: any) => item.n))).toEqual(Array.from({ length: 300 }, (_, i) => i));
  expect(runs.map(({ buffer }) => buffer.itemCount)).toEqual([100, 100, 100]);
});

it("an item sent again counts once", async () => {
  const w = await startWorker([{ id: "many", ...window(4) }]);
  await put(w, "many", [n("key", { idempotencyKey: "k" }), n("key again", { idempotencyKey: "k" }), n("request", { requestId: "r" }), n("request again", { requestId: "r" })]);
  // A key is for its own bufferKey, and until its time is over.
  await put(w, "many", [n("another key", { idempotencyKey: "k", bufferKey: "x" }), n("short", { idempotencyKey: "s", idempotencyKeyTTL: "1s" })]);
  await Bun.sleep(1_500);
  await put(w, "many", [n("still the key", { idempotencyKey: "k" }), n("short again", { idempotencyKey: "s", idempotencyKeyTTL: "1s" })]);
  expect((await windows(w, 1)).map(held)).toEqual([[["key", "request", "short", "short again"], "count", null]]);
  await put(w, "many", [n("after its window ran", { idempotencyKey: "k" }), n(1), n(2), n(3), n(4)]);
  expect((await windows(w, 1)).map(held)).toEqual([[[1, 2, 3, 4], "count", null]]);
});

it("a window is closed before it holds more than 3 MB", async () => {
  const w = await startWorker([{ id: "many", ...window(1000) }]);
  const text = "x".repeat(120 * 1024);
  await put(w, "many", Array.from({ length: 15 }, () => ({ payload: text })));
  await put(w, "many", Array.from({ length: 15 }, () => ({ payload: text })));
  const [taken] = await until(() => w.takeAll(), (all) => all.length > 0, 20_000);
  const { buffer } = await w.read(taken!.run.friendlyId);
  expect([buffer.itemCount, buffer.closeReason]).toEqual([25, "size"]);
});

it("a run started without the buffer is a plain one", async () => {
  const w = await startWorker([{ id: "many", ...window() }]);
  const id = await w.trigger("many", {}, { n: 1 });
  const taken: any = await w.take(id);
  const { payload, buffer } = await w.read(id);
  record("a direct run", { payload, buffer: buffer ?? null, taskKind: taken.run.annotations.taskKind });
});

it("a window run again holds the same items, or the ones given", async () => {
  const w = await startWorker([{ id: "many", ...window(2) }]);
  await put(w, "many", [n(1), n(2)]);
  const [run] = await windows(w, 1);
  const again = async (body?: object) => {
    const { status, body: said } = await w.call("POST", `/api/v1/runs/${run.id}/replay`, body);
    if (status !== 200) return { status, said };
    const { payload, buffer } = await w.read(said.id);
    return { payload, itemCount: buffer.itemCount, closeReason: buffer.closeReason, sameTimes: buffer.closedAt === run.buffer.closedAt };
  };
  record("again", {
    "as it was": await again(),
    "other items": await again({ payload: [{ n: 9 }, "text", null] }),
    superjson: await again({ payload: '{"json":[{"at":"2026-01-01T00:00:00.000Z"}],"meta":{"values":{"0.at":["Date"]}}}', payloadType: "application/super+json" }),
    "no list": await again({ payload: { n: 1 } }),
  });
});

it("a window whose task changed meanwhile becomes a failed run that keeps the items", async () => {
  const w = await startWorker([{ id: "many", ...window(2) }, { id: "gone", ...window(100, "4s") }]);
  await put(w, "gone", [n(1, { tags: ["t"] })]);
  await w.register([{ id: "gone" }]);
  const [run] = await until(async () => (await must(w.call("GET", "/api/v1/runs"))).data, (runs) => runs.length === 1, 45_000);
  const { status, payload, error, tags, buffer } = await w.read(run.id);
  record("a task that is regular now", { status, payload, message: error.message, tags, buffer: buffer ?? null });
}, 90_000);

it("deployed code has windows of its own, one for each region", async () => {
  const d = await deployer();
  await d.deploy([{ id: "many", ...window(2) } as any]);
  const put = (items: Item[]) => d.call("POST", "/api/v1/tasks/many/buffer", { items }, d.secretKey);
  record("a deployed task", await put([n(1), n(2), n(3)]));
  const runs = await until(async () => (await must(d.call("GET", "/api/v1/runs", undefined, d.secretKey))).data, (list) => list.length === 1, 30_000);
  expect(held(await d.run(runs[0].id))).toEqual([[1, 2], "count", null]);
});
