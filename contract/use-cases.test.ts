// Whole pieces of work on the official SDK and CLI, as a product would use them: use-cases/src/tasks.ts has the code of the runs.
// The official server must pass every test before a failure on ours means anything. `--max-concurrency 3` keeps the machine free enough.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { configure, idempotencyKeys, runs, tasks, wait } from "@trigger.dev/sdk";
import { startDev } from "./dev.ts";
import { TARGET, account } from "./target.ts";
import type * as work from "./use-cases/src/tasks.ts";

let dev: Awaited<ReturnType<typeof startDev>> | undefined;
beforeAll(async () => {
  configure({ baseURL: TARGET.url, accessToken: account().devKey });
  dev = await startDev("use-cases");
}, 70_000);
afterAll(async () => dev?.stop());

const it = (name: string, body: () => Promise<void>) => test.concurrent(name, body, 110_000);
const mark = () => crypto.randomUUID().slice(0, 8);
const ended = (id: string) => runs.poll(id, { pollIntervalMs: 250 });
/** Waits until a run says something about itself. */
async function until(id: string, seen: (run: Awaited<ReturnType<typeof runs.retrieve>>) => unknown) {
  for (let i = 0; i < 120; i++) {
    const run = await runs.retrieve(id);
    if (seen(run)) return run;
    await Bun.sleep(250);
  }
  throw new Error(`${id} never got there`);
}
const log = (run: { metadata?: Record<string, unknown> }) => run.metadata?.log as string[];

const buy = (more: object) => ({ id: mark(), lines: [{ sku: "mug", quantity: 2 }, { sku: "cap", quantity: 1 }], cents: 4200, ...more });

it("an order: stock is reserved, the payment tried until it works, and the order shipped", async () => {
  const order = buy({});
  const run = await ended((await tasks.trigger<typeof work.order>("process-order", order)).id);
  expect(run.output).toEqual({ id: order.id, state: "shipped", items: 3, charge: "ch_4200", attempts: 3 });
  expect([run.metadata, (await runs.retrieve(run.id)).relatedRuns.children?.length]).toEqual([{ status: "shipped" }, 3]);
});

it("an order with something out of stock is refused before the payment", async () => {
  const run = await ended((await tasks.trigger<typeof work.order>("process-order", buy({ lines: [{ sku: "mug", quantity: 1 }, { sku: "missing", quantity: 1 }] }))).id);
  expect(run.output).toMatchObject({ state: "refused", missing: ["missing"] });
  expect((await runs.retrieve(run.id)).relatedRuns.children?.map((child) => [child.taskIdentifier, child.status]).toSorted()).toEqual([["reserve-stock", "COMPLETED"], ["reserve-stock", "FAILED"]]);
});

for (const yes of [true, false])
  it(`an order that waits for a person is ${yes ? "shipped after a yes" : "paid back after a no"}`, async () => {
    const token = await wait.createToken({ timeout: "1m" });
    const { id } = await tasks.trigger<typeof work.order>("process-order", buy({ token: token.id }));
    await until(id, (run) => run.metadata?.status === "waiting for a person");
    await wait.completeToken(token, { yes });
    const run = await ended(id);
    expect(run.output).toMatchObject(yes ? { state: "shipped", items: 3 } : { state: "undone", refunded: "ch_4200" });
  });

it("an order asked twice with one key charges once", async () => {
  const order = buy({});
  const both = [await tasks.trigger("process-order", order), await tasks.trigger("process-order", order)];
  const done = await Promise.all(both.map(({ id }) => ended(id)));
  expect(both[0]!.id).not.toBe(both[1]!.id);
  const charges = await Promise.all(done.map(async ({ id }) => (await runs.retrieve(id)).relatedRuns.children?.filter((child) => child.taskIdentifier === "charge-card").length));
  expect(charges.toSorted()).toEqual([0, 1]);
  expect(done.map((run) => run.output.charge)).toEqual(["ch_4200", "ch_4200"]);
});

it("forty jobs under a limit of four are never more than four at once, and come back in order", async () => {
  const run = await ended((await tasks.trigger<typeof work.gallery>("make-gallery", { count: 40 })).id);
  expect(run.output).toMatchObject({ order: Array.from({ length: 40 }, (_, n) => n), withinLimit: true });
});

it("one customer's jobs go one by one while another's go beside them", async () => {
  const handles = await Promise.all(["a", "b"].flatMap((customer) => [1, 2, 3].map((n) => tasks.trigger<typeof work.sync>("sync-customer", { customer, n }, { concurrencyKey: customer }))));
  const spans = (await Promise.all(handles.map(({ id }) => ended(id)))).map((run) => run.output as { customer: string; start: number; end: number });
  const over = (a: (typeof spans)[number], b: (typeof spans)[number]) => a !== b && a.start < b.end && b.start < a.end;
  const of = (customer: string) => spans.filter((span) => span.customer === customer);
  for (const customer of ["a", "b"]) expect(of(customer).some((a) => of(customer).some((b) => over(a, b)))).toBe(false);
  expect(of("a").some((a) => of("b").some((b) => over(a, b)))).toBe(true);
});

const LIVES = {
  well: ["attempt 1", "success", "complete true", "cleanup"],
  second: ["attempt 1", "caught second time", "cleanup", "attempt 2", "success", "complete true", "cleanup"],
  never: ["attempt 1", "caught never time", "failure never time", "complete false", "cleanup"],
};
for (const mode of ["well", "second", "never"] as const)
  it(`what is called around a run that goes ${mode === "never" ? "wrong for good" : mode === "second" ? "well at the second attempt" : "well"}`, async () => {
    const run = await ended((await tasks.trigger<typeof work.life>("tells-its-life", { mode })).id);
    expect([run.status, log(run).toSorted()]).toEqual([mode === "never" ? "FAILED" : "COMPLETED", LIVES[mode].toSorted()]);
    expect(log(run)[0]).toBe("attempt 1");
  });

it("dates, maps, sets, big numbers, addresses and undefined go in and out as they are", async () => {
  const payload = { when: new Date("2026-02-28T23:59:59.999Z"), map: new Map([["ç", { deep: [1, null] }]]), set: new Set([3, 1]), big: 2n ** 70n, url: new URL("https://example.com/a?b=ç"), nothing: undefined, text: "日本語 🧱 \u0000 \\ \"" };
  const run = await ended((await tasks.trigger("keeps-values", payload)).id);
  // Read from outside, they are what JSON can say.
  const plain = { ...payload, when: "2026-02-28T23:59:59.999Z", map: [["ç", { deep: [1, null] }]], set: [3, 1], big: String(payload.big), url: payload.url.href, nothing: null };
  expect(run.payload).toEqual(plain);
  expect(run.output).toEqual({ ...plain, kinds: [true, true, true, "bigint", true, true] });
  expect((await runs.list({ taskIdentifier: "keeps-values" })).data.length).toBeGreaterThan(0);
});

it("a payload is changed by its schema, and one it refuses fails the run without another attempt", async () => {
  const good = await ended((await tasks.trigger("checks-payload", { email: "Ana@Example.com" })).id);
  expect(good.output).toEqual({ email: "ana@example.com", age: 18 });
  const bad = await ended((await tasks.trigger("checks-payload", { email: "nobody" })).id);
  expect([bad.status, bad.attemptCount, bad.error?.message]).toEqual(["FAILED", 1, "TASK_INPUT_ERROR: Error: not an email"]);
});

it("runs three levels down add to the root's counters", async () => {
  const run = await ended((await tasks.trigger("tree", {})).id);
  expect(run.output).toEqual({ total: 55 });
  expect((await until(run.id, (run) => run.metadata?.leaves === 6)).metadata).toEqual({ leaves: 6 });
  const branches = (await runs.retrieve(run.id)).relatedRuns.children!;
  const sums = await Promise.all(branches.map(async ({ id }) => (await until(id, (run) => run.metadata?.sum !== undefined)).metadata!.sum as number));
  expect([sums.toSorted((a, b) => a - b), branches.length, branches.every((run) => run.depth === 1)]).toEqual([[3, 12], 2, true]);
});

it("stopping a run stops the one it started", async () => {
  const { id } = await tasks.trigger("long-parent", {});
  const child = (await until(id, (run) => run.metadata?.child)).metadata!.child as string;
  await until(child, (run) => ["EXECUTING", "WAITING"].includes(run.status));
  await runs.cancel(id);
  expect((await Promise.all([ended(id), ended(child)])).map((run) => run.status)).toEqual(["CANCELED", "CANCELED"]);
});

it("a run past its longest time ends as timed out", async () => {
  // The SDK's own `poll` goes on for ever on this state.
  const run = await until((await tasks.trigger("takes-too-long", {})).id, (run) => run.finishedAt);
  expect([run.status, run.error?.message]).toEqual(["TIMED_OUT", "trigger.dev internal error (MAX_DURATION_EXCEEDED)"]);
});

it("payloads and outputs too big for a message go between runs whole", async () => {
  expect((await ended((await tasks.trigger("reads-big", {})).id)).output).toEqual({ got: 700_000, back: 800_000 });
});

it("a payload too big for a message can be sent from outside, and its output read", async () => {
  const run = await ended((await tasks.trigger("big-values", { text: "é".repeat(600_000), size: 600_000 })).id);
  expect([run.output.got, run.output.text.length, run.payload.text.length]).toEqual([600_000, 600_000, 600_000]);
});

it("a parent sees why its child failed, and can go on", async () => {
  expect((await ended((await tasks.trigger("copes", {})).id)).output).toEqual({ ok: false, error: ["TypeError", "broken inside"], thrown: ["SubtaskUnwrapError", "broken inside"] });
});

it("a run tried three times sends each letter once", async () => {
  const run = await ended((await tasks.trigger("campaign", { people: ["a", "b", "c"] })).id);
  expect([run.status, run.attemptCount, new Set(log(run)).size, log(run).length]).toEqual(["COMPLETED", 3, 1, 3]);
  expect((await runs.retrieve(run.id)).relatedRuns.children?.length).toBe(3);
});

it("a run tags itself, starts another and finds it by its tag", async () => {
  const tag = mark();
  const run = await ended((await tasks.trigger("watches", { mark: tag })).id);
  expect([run.output, run.tags.toSorted()]).toEqual([{ status: "COMPLETED", to: "z" }, [tag, "seen"].toSorted()]);
  let found = await runs.list({ tag, status: "COMPLETED" });
  for (let i = 0; i < 40 && found.data.length < 2; i++) (await Bun.sleep(250)), (found = await runs.list({ tag, status: "COMPLETED" })); // The official's lists come a moment late.
  expect(found.data.map((run) => run.taskIdentifier).toSorted()).toEqual(["send-letter", "watches"]);
});

it("a burst of changes builds the index once, with the last one", async () => {
  const debounce = { key: mark(), delay: "3s", mode: "trailing" as const };
  const ids = new Set<string>();
  for (let change = 1; change <= 8; change++) ids.add((await tasks.trigger<typeof work.index>("build-index", { change }, { debounce })).id);
  expect(ids.size).toBe(1);
  expect((await ended([...ids][0]!)).output).toEqual({ change: 8 });
});

it("what matters more goes first when a queue has room for one", async () => {
  const first = await tasks.trigger<typeof work.important>("by-importance", { name: "holds", ms: 4_000 });
  await until(first.id, (run) => run.status === "EXECUTING");
  const handles = [];
  for (const [name, priority] of [["low", 0], ["high", 600], ["middle", 60]] as const) handles.push(await tasks.trigger<typeof work.important>("by-importance", { name }, { priority }));
  const done = (await Promise.all(handles.map(({ id }) => ended(id)))).map((run) => run.output!);
  expect(done.toSorted((a, b) => a.at - b.at).map(({ name }) => name)).toEqual(["high", "middle", "low"]);
});

it("a run waits for a time, for a date, for a token nobody answers and for one that is ready", async () => {
  expect((await ended((await tasks.trigger("waits-each-way", {})).id)).output).toEqual({ waited: true, none: false, known: { by: "myself" } });
});

it("a key that is reset starts the work again, and one that ends does so by itself", async () => {
  const key = await idempotencyKeys.create(mark(), { scope: "global" });
  const send = async (options: object) => (await tasks.trigger("send-letter", { to: "a" }, options)).id;
  const first = await send({ idempotencyKey: key });
  expect(await send({ idempotencyKey: key })).toBe(first);
  await idempotencyKeys.reset("send-letter", key);
  expect(await send({ idempotencyKey: key })).not.toBe(first);
  const short = { idempotencyKey: await idempotencyKeys.create(mark(), { scope: "global" }), idempotencyKeyTTL: "2s" };
  const second = await send(short);
  await Bun.sleep(2_500);
  expect(await send(short)).not.toBe(second);
});

it("a hundred runs of one call all end, and are listed page by page without one lost or seen twice", async () => {
  const tag = mark();
  await tasks.batchTrigger<typeof work.letter>("send-letter", Array.from({ length: 100 }, (_, n) => ({ payload: { to: `p${n}` }, options: { tags: [tag] } })));
  const seen: string[] = [];
  for (let i = 0; i < 160; i++) {
    seen.length = 0;
    for await (const run of runs.list({ tag, status: "COMPLETED", limit: 30 })) seen.push(run.id);
    if (seen.length >= 100) break;
    await Bun.sleep(500);
  }
  expect([seen.length, new Set(seen).size]).toEqual([100, 100]);
});
