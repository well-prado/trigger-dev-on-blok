// How many runs go on at once: the limits a task has of its own, the ones with a name that tasks share, and how a person
// or a program looks at them and changes them.
import { expect, test } from "bun:test";
import { apiClientManager } from "@trigger.dev/core/v3";
import { concurrencyLimits, queues } from "@trigger.dev/sdk";
import { TARGET } from "./target.ts";
import { must, startWorker, type Answer } from "./worker.ts";

const it = (name: string, body: () => Promise<void>) => test.concurrent(name, body, 60_000);
const refused = ({ status, body }: Answer) => ({ status, error: body.error });
type Worker = Awaited<ReturnType<typeof startWorker>>;

/** The SDK as it works for the environment of a worker. */
const inside = <T>(w: Worker, work: () => Promise<T>) => apiClientManager.runWithConfig({ baseURL: TARGET.url, accessToken: w.key }, work);
const names = (taken: { run: { friendlyId: string } }[], known: Record<string, string>) => taken.map(({ run }) => known[run.friendlyId]!).toSorted();

/** Starts one run for each name, and says which of them may go on. */
async function crowd(w: Worker, wanted: [name: string, task: string, options?: object][]) {
  const known: Record<string, string> = {};
  for (const [name, task, options] of wanted) known[await w.trigger(task, options)] = name;
  const snapshots: Record<string, string> = {};
  return {
    async goesOn() {
      const taken = await w.takeAll();
      for (const { run, snapshot } of taken) snapshots[known[run.friendlyId]!] = snapshot.friendlyId;
      return names(taken, known);
    },
    async ends(name: string) {
      const id = Object.entries(known).find(([, one]) => one === name)![0];
      const started = await w.start(id, snapshots[name]!);
      expect((await w.done(id, started.body.snapshot.friendlyId)).status).toBe(200);
    },
  };
}
/** What a call of the SDK is refused with. */
const says = (asked: PromiseLike<unknown>) => Promise.resolve(asked).then(() => "nothing", (err: Error) => err.message);
const key = (concurrencyKey: string) => ({ concurrencyKey });

it("a task has a limit for each key and one for all of them", async () => {
  const w = await startWorker([{ id: "t", concurrency: { inline: { perKey: 1, total: 2 } } }]);
  const c = await crowd(w, [["a1", "t", key("a")], ["a2", "t", key("a")], ["b1", "t", key("b")], ["c1", "t", key("c")]]);
  expect(await c.goesOn()).toEqual(["a1", "b1"]);
  await c.ends("b1");
  expect(await c.goesOn()).toEqual(["c1"]);
  await c.ends("a1");
  expect(await c.goesOn()).toEqual(["a2"]);
});

it("tasks share a limit with a name, and a run may take others or none", async () => {
  const w = await startWorker([]);
  await w.register([{ id: "a", concurrency: { limits: ["shared"] } }, { id: "b", concurrency: { limits: ["shared"] } }, { id: "c", concurrency: { inline: { total: 1 }, limits: ["shared"] } }], undefined, {
    concurrencyLimits: [{ name: "shared", total: 2 }, { name: "other", total: 1 }],
  });
  const c = await crowd(w, [
    ["a1", "a"], ["free", "a", { concurrency: [] }], ["other1", "a", { concurrency: ["other"] }],
    // A name nobody declared limits nothing.
    ["unknown", "a", { concurrency: ["unknown"] }],
    // Its own limit still counts, whatever names it takes.
    ["own1", "c", { concurrency: [] }], ["own2", "c", { concurrency: [] }],
    ["b1", "b"], ["b2", "b"],
  ]);
  expect(await c.goesOn()).toEqual(["a1", "b1", "free", "other1", "own1", "unknown"]);
  await c.ends("a1");
  expect(await c.goesOn()).toEqual(["b2"]);
  await c.ends("own1");
  expect(await c.goesOn()).toEqual(["own2"]);
});

it("a limit with a name follows the key of the run, or one of its own", async () => {
  const w = await startWorker([]);
  await w.register([{ id: "s", concurrency: { inline: { perKey: 2 }, limits: ["org"] } }, { id: "plain" }], undefined, { concurrencyLimits: [{ name: "org", perKey: 1 }, { name: "late", perKey: 1 }] });
  const c = await crowd(w, [
    ["x1", "s", key("x")], ["x2", "s", key("x")],
    ["y1", "s", { concurrencyKey: { default: "y", org: "acme" } }], ["z1", "s", { concurrencyKey: { default: "z", org: "acme" } }],
    // The name of a limit the task does not hold adds that one.
    ["p1", "plain", { concurrencyKey: { default: "1", late: "k" } }], ["p2", "plain", { concurrencyKey: { default: "2", late: "k" } }],
    ["none1", "s"], ["none2", "s"],
  ]);
  expect(await c.goesOn()).toEqual(["none1", "p1", "x1", "y1"]);
  await c.ends("y1");
  await c.ends("p1");
  await c.ends("none1");
  expect(await c.goesOn()).toEqual(["none2", "p2", "z1"]);
});

it("a task in a queue it shares keeps a limit of its own", async () => {
  const w = await startWorker([]);
  await w.register([{ id: "a", queue: { name: "q" }, concurrency: { inline: { total: 1 }, limits: ["n"] } }, { id: "b", queue: { name: "q" } }], undefined, { queues: [{ name: "q", concurrencyLimit: 2 }] });
  const c = await crowd(w, [["a1", "a"], ["b1", "b"], ["b2", "b"], ["a2", "a", { concurrency: [] }]]);
  expect(await c.goesOn()).toEqual(["a1", "b1"]);
  await c.ends("b1");
  expect(await c.goesOn()).toEqual(["b2"]);
  await c.ends("a1");
  expect(await c.goesOn()).toEqual(["a2"]);
  const listed = await inside(w, () => concurrencyLimits.list());
  expect(listed.data.map(({ name, total }) => [name, total.current])).toEqual([["n", null], ["task/a", 1]]);
  // In no queue of others anymore, its limit is the one of its own queue.
  await w.register([{ id: "a", concurrency: { inline: { total: 3 } } }]);
  expect(await inside(w, () => concurrencyLimits.retrieve("task/a"))).toMatchObject({ name: "task/a", total: { current: 3 } });
  expect((await inside(w, () => concurrencyLimits.list())).data.map(({ name }) => name)).toEqual(["n", "task/a"]);
});

it("a run made again holds the limits it held, and those of a batch hold theirs", async () => {
  const w = await startWorker([]);
  await w.register([{ id: "my task", queue: { name: "q" }, concurrency: { inline: { total: 1 } } }], undefined, { concurrencyLimits: [{ name: "n", total: 1 }] });
  const c = await crowd(w, [["one", "my task", { concurrency: ["n"] }]]);
  expect(await c.goesOn()).toEqual(["one"]);
  await c.ends("one");
  const [first] = (await w.call("GET", "/api/v1/runs", undefined)).body.data;
  const again = await must(w.call("POST", `/api/v1/runs/${first.id}/replay`, {}));
  expect(again.id).toStartWith("run_");
  const items = [["n"], []].map((concurrency) => ({ task: "my task", payload: {}, options: { concurrency } }));
  expect((await w.call("POST", "/api/v2/tasks/batch", { items: [...items, { task: "my task", options: { concurrency: ["a", "b"], concurrencyKey: { default: "x", c: "1", d: "2" } } }] })).status).toBe(202);
  await inside(w, async () => {
    // However its id reads, the limit of a task is found by it.
    // The official server counts one as running before anybody took it.
    const holders = async (name: string) => {
      const { queued, running } = await concurrencyLimits.retrieve(name);
      return queued + running;
    };
    for (let n = 0; n < 50 && (await holders("task/my task")) < 3; n++) await Bun.sleep(100);
    expect([await holders("n"), await holders("task/my task")]).toEqual([2, 3]);
  });
  expect(await w.takeAll()).toHaveLength(1);
});

it("a run that asks for limits it cannot have is refused", async () => {
  const w = await startWorker([]);
  await w.register([{ id: "a", queue: { name: "q" }, concurrency: { inline: { total: 1 }, limits: ["n"] } }]);
  const ask = async (options: object) => (await w.call("POST", "/api/v1/tasks/a/trigger", { payload: {}, options })).status;
  expect(await ask({ concurrency: ["bad name"] })).toBe(400);
  expect(await ask({ concurrency: ["a", "b", "c"] })).toBe(400);
  expect(await ask({ concurrencyKey: { org: "x" } })).toBe(400);
  expect(await ask({ concurrencyKey: { default: "x", "not good": "y" } })).toBe(400);
  expect(await ask({ concurrencyKey: { default: "x", org: "" } })).toBe(400);
  expect(await ask({ concurrencyKey: 5 })).toBe(200);
  const many = { concurrency: ["b", "c"], concurrencyKey: { default: "x", d: "1", e: "2" } };
  expect(refused(await w.call("POST", "/api/v1/tasks/a/trigger", { payload: {}, options: many }))).toEqual({
    status: 422, error: "A run can hold at most four concurrency limits, counting the task's inline limit and any added by a concurrencyKey entry; this request resolves to 5.",
  });
  expect(await ask({ ...many, concurrencyKey: { default: "x", d: "1" } })).toBe(200);
});

it("code that declares limits it cannot have is refused, and leaves nothing behind", async () => {
  const w = await startWorker([]);
  const answers = async (tasks: Parameters<Worker["offer"]>[0], more: object = {}) => {
    const { status, body } = await w.offer(tasks, undefined, more);
    return [status, body.error];
  };
  expect(await answers([{ id: "a", queue: { name: "limit/x" } }])).toEqual([400, 'Task "a": queue names starting with "limit/" are reserved for concurrency limits.']);
  expect(await answers([{ id: "a" }], { queues: [{ name: "limit/x" }] })).toEqual([400, 'Queue "limit/x": queue names starting with "limit/" are reserved for concurrency limits.']);
  expect(await answers([{ id: "a", queue: { name: "q", concurrencyLimit: 1 }, concurrency: { inline: { total: 1 } } }])).toEqual([400, 'Task "a" declares both a queue concurrencyLimit and the concurrency option; use concurrency.']);
  expect(await answers([{ id: "a", queue: { name: "q" }, concurrency: { inline: { total: 1 }, limits: ["x", "y"] } }])).toEqual([400, 'Task "a": an inline limit on a shared queue uses a gate slot, so at most one named limit can be combined with it.']);
  expect(await answers([{ id: "a" }], { concurrencyLimits: [{ name: "x y", total: 1 }] })).toEqual([400, 'Concurrency limit name "x y" must be 1-122 characters using only letters, numbers, underscores and hyphens.']);
  expect((await inside(w, () => queues.list())).data).toEqual([]);
});

const bound = (current: number | null, base = current) => ({ current, base, override: null, overriddenAt: null });

it("a limit is read, changed, paused and put back", async () => {
  const w = await startWorker([]);
  const declare = (total: number) => w.register([{ id: "a", concurrency: { inline: { perKey: 3 }, limits: ["n"] } }], undefined, { concurrencyLimits: [{ name: "n", perKey: 2, total }] });
  await declare(500);
  const c = await crowd(w, [["a1", "a", key("x")], ["a2", "a", key("x")], ["a3", "a", key("x")], ["b1", "a", key("y")]]);
  expect(await c.goesOn()).toEqual(["a1", "a2", "b1"]);
  await inside(w, async () => {
    const id = expect.stringMatching(/^climit_/);
    expect(await concurrencyLimits.retrieve("n")).toEqual({ id, name: "n", perKey: bound(2), total: bound(300, 500), running: 3, queued: 1, paused: false });
    expect(await concurrencyLimits.retrieve("task/a")).toEqual({ id, name: "task/a", perKey: bound(3), total: bound(null), running: 3, queued: 1, paused: false });
    expect(await concurrencyLimits.retrieve("n", { concurrencyKey: "x" })).toEqual({ name: "n", concurrencyKey: "x", perKey: { current: 2, base: 2, override: null, expiresAt: null }, running: 2, paused: false });

    expect(await concurrencyLimits.override("n", { perKey: 3 })).toMatchObject({ perKey: { current: 3, base: 2, override: 3, overriddenAt: expect.any(Date) }, total: bound(300, 500) });
    expect(await c.goesOn()).toEqual(["a3"]);
    // New code changes what was declared, not what a person set.
    await declare(50);
    expect(await concurrencyLimits.retrieve("n")).toMatchObject({ perKey: { current: 3, base: 2, override: 3 }, total: bound(50), running: 4, queued: 0 });
    expect(await concurrencyLimits.reset("n")).toMatchObject({ perKey: bound(2), total: bound(50) });
    expect(await says(concurrencyLimits.reset("n"))).toEndWith("Concurrency limit has no override to reset");
    expect(await says(concurrencyLimits.override("n", { total: 301 }))).toEndWith("`total` (301) cannot exceed the environment limit (300)");
    expect(await says(concurrencyLimits.retrieve("nothing"))).toEndWith("Concurrency limit not found");
    expect(await says(concurrencyLimits.retrieve("task/none"))).toEndWith("Concurrency limit not found");

    expect(await concurrencyLimits.pause("n")).toMatchObject({ paused: true, perKey: bound(2) });
    const later = await crowd(w, [["c1", "a", key("z")]]);
    expect(await later.goesOn()).toEqual([]);
    expect(await concurrencyLimits.resume("n")).toMatchObject({ paused: false });
    expect(await later.goesOn()).toEqual(["c1"]);
    const { data, pagination } = await concurrencyLimits.list({ page: 1, perPage: 1 });
    expect([data.map(({ name }) => name), pagination]).toEqual([["n"], { currentPage: 1, totalPages: 2, count: 2 }]);
  });
});

it("one key of a limit has another for a while", async () => {
  const w = await startWorker([]);
  await w.register([{ id: "a", concurrency: { limits: ["n", "all"] } }], undefined, { concurrencyLimits: [{ name: "n", perKey: 1 }, { name: "all", total: 9 }] });
  await inside(w, async () => {
    const set = await concurrencyLimits.override("n", { concurrencyKey: "x", perKey: 2, ttl: "1d12h" });
    expect(set).toEqual({ name: "n", concurrencyKey: "x", perKey: { current: 2, base: 1, override: 2, expiresAt: expect.any(Date) }, running: 0, paused: false });
    expect(Math.round((set.perKey.expiresAt!.getTime() - Date.now()) / 3_600_000)).toBe(36);
    await concurrencyLimits.override("n", { concurrencyKey: "z", perKey: 0 });
    const c = await crowd(w, [["x1", "a", key("x")], ["x2", "a", key("x")], ["x3", "a", key("x")], ["y1", "a", key("y")], ["y2", "a", key("y")], ["z1", "a", key("z")]]);
    expect(await c.goesOn()).toEqual(["x1", "x2", "y1"]);
    expect(await concurrencyLimits.reset("n", { concurrencyKey: "z" })).toMatchObject({ concurrencyKey: "z", perKey: { current: 1, override: null, expiresAt: null } });
    expect(await c.goesOn()).toEqual(["z1"]);
    expect(await says(concurrencyLimits.override("n", { concurrencyKey: "x", perKey: 1, ttl: "31d" }))).toEndWith('`ttl` must be a duration such as "7d" or a number of seconds, up to 30 days');
    expect(await says(concurrencyLimits.override("all", { concurrencyKey: "x", perKey: 1 }))).toEndWith('Concurrency limit "all" has no perKey bound to override for a key');
  });
  expect(refused(await w.call("POST", "/api/v1/concurrency-limits/n/override", {})).status).toBe(400);
  expect(refused(await w.call("POST", "/api/v1/concurrency-limits/n/override", { perKey: 1, ttl: "1d" })).status).toBe(400);
});

it("a queue is listed, changed, paused and put back", async () => {
  const w = await startWorker([]);
  await w.register([{ id: "a", queue: { name: "q" } }, { id: "b" }, { id: "c", concurrency: { inline: { total: 1 } } }], undefined, { queues: [{ name: "q", concurrencyLimit: 1 }] });
  await inside(w, async () => {
    const q = { type: "custom" as const, name: "q" };
    const common = { id: expect.stringMatching(/^queue_/), running: 0, queued: 0, paused: false };
    const none = { base: null, override: null, overriddenAt: null, overriddenBy: null };
    const { data, pagination } = await queues.list();
    expect(data.toSorted((x, y) => (x.name < y.name ? -1 : 1))).toEqual([
      { ...common, name: "b", type: "task", version: "V1", concurrencyLimit: null, concurrency: { ...none, current: null } },
      { ...common, name: "c", type: "task", version: "V2", concurrencyLimit: null },
      { ...common, name: "q", type: "custom", version: "V1", concurrencyLimit: 1, concurrency: { ...none, current: 1 } },
    ] as never);
    expect(pagination).toEqual({ currentPage: 1, totalPages: 1, count: 3 });
    const c = await crowd(w, [["a1", "a"], ["a2", "a"], ["b1", "b"]]);
    expect(await c.goesOn()).toEqual(["a1", "b1"]);
    expect(await queues.overrideConcurrencyLimit(q, 2)).toMatchObject({ running: 1, queued: 1, concurrencyLimit: 2, concurrency: { current: 2, base: 1, override: 2, overriddenAt: expect.any(Date), overriddenBy: null } });
    expect(await c.goesOn()).toEqual(["a2"]);
    expect(await queues.resetConcurrencyLimit(q)).toMatchObject({ concurrencyLimit: 1, concurrency: { current: 1, override: null } });
    expect(await says(queues.resetConcurrencyLimit(q))).toEndWith("Queue is not overridden");
    expect(await says(queues.overrideConcurrencyLimit(q, 301))).toEndWith("Concurrency limit (301) cannot exceed the environment limit (300)");
    expect(await says(queues.overrideConcurrencyLimit({ type: "task", name: "c" }, 1))).toContain("This queue's concurrency is declared with the task `concurrency` option");
    expect(await says(queues.overrideConcurrencyLimit({ type: "task", name: "z" }, 1))).toEndWith("Queue not found");
    expect(await queues.pause(q)).toMatchObject({ name: "q", paused: true });
    expect(await says(queues.pause({ type: "custom", name: "z" }))).toEndWith("queue-not-found");
    const { id } = await queues.retrieve(q);
    expect(await queues.resume(id)).toMatchObject({ name: "q", paused: false });
  });
  const percent = await w.call("POST", "/api/v1/queues/q/concurrency/override", { type: "custom", percent: 25 });
  expect(percent.body).toMatchObject({ concurrencyLimit: 75 });
  expect((await w.call("POST", "/api/v1/queues/q/concurrency/override", { type: "custom", percent: 25, concurrencyLimit: 1 })).status).toBe(400);
});

it("an environment goes up to twice its limit when several queues have runs, but one queue does not", async () => {
  const w = await startWorker([{ id: "one" }, { id: "two" }, { id: "three" }]);
  const add = async (task: string, many: number) => {
    const { id } = await must(w.call("POST", "/api/v3/batches", { runCount: many }));
    const items = Array.from({ length: many }, (_, index) => JSON.stringify({ index, task, payload: index })).join("\n");
    const res = await fetch(new URL(`/api/v3/batches/${id}/items`, TARGET.url), { method: "POST", headers: { authorization: `Bearer ${w.key}`, "content-type": "application/x-ndjson" }, body: items });
    expect(res.status).toBe(200);
  };
  await Promise.all([add("one", 320), add("two", 320)]);
  let taken = 0;
  for (const end = Date.now() + 40_000; Date.now() < end && taken < 600; await Bun.sleep(200)) taken += (await w.takeAll()).length;
  const running = async (name: string) => (await must(w.call("GET", `/api/v1/queues/${name}?type=task`))).running;
  expect([await running("one"), await running("two")]).toEqual([300, 300]);
  await add("three", 1);
  await Bun.sleep(1000);
  expect(await w.takeAll()).toEqual([]);
});
