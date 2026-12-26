// Whole pieces of work, as a product would write them. use-cases.test.ts runs each on both servers.
import { AbortTaskRunError, batch, idempotencyKeys, logger, metadata, queue, runs, schemaTask, tags, task, tasks, wait } from "@trigger.dev/sdk";

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** What happened, in the order it did, told to the root of the runs. */
const say = (what: string) => metadata.root.append("log", what);

// 1. An order: stock for each line, a payment that fails at first, a person's yes above a value, and all undone when the answer is no.
type Order = { id: string; lines: { sku: string; quantity: number }[]; cents: number; token?: string };
export const reserve = task({
  id: "reserve-stock",
  run: async ({ sku, quantity }: Order["lines"][number]) => {
    if (sku === "missing") throw new AbortTaskRunError("out of stock");
    return { sku, reserved: quantity };
  },
});
export const charge = task({
  id: "charge-card",
  retry: { maxAttempts: 4, minTimeoutInMs: 100, maxTimeoutInMs: 200, factor: 1 },
  run: async ({ cents }: { cents: number }, { ctx }) => {
    if (ctx.attempt.number < 3) throw new Error("the bank did not answer");
    return { charge: `ch_${cents}`, attempts: ctx.attempt.number };
  },
});
export const refund = task({ id: "refund-card", run: async ({ charge }: { charge: string }) => ({ refunded: charge }) });
export const order = task({
  id: "process-order",
  retry: { maxAttempts: 1 },
  run: async ({ id, lines, cents, token }: Order) => {
    metadata.set("status", "reserving");
    const stock = await reserve.batchTriggerAndWait(lines.map((payload) => ({ payload })));
    const missing = stock.runs.flatMap((run, index) => (run.ok ? [] : [lines[index]!.sku]));
    if (missing.length > 0) return { id, state: "refused", missing };
    metadata.set("status", "charging");
    const paid = await charge.triggerAndWait({ cents }, { idempotencyKey: await idempotencyKeys.create(`charge-${id}`, { scope: "global" }) }).unwrap();
    if (token) {
      metadata.set("status", "waiting for a person");
      const answer = await wait.forToken<{ yes: boolean }>(token);
      if (!answer.ok || !answer.output.yes) return { id, state: "undone", ...(await refund.triggerAndWait({ charge: paid.charge }).unwrap()) };
    }
    metadata.set("status", "shipped");
    return { id, state: "shipped", items: stock.runs.reduce((sum, run) => sum + (run.ok ? run.output.reserved : 0), 0), ...paid };
  },
});

// 2. Many small jobs under a limit of a queue.
export const narrow = queue({ name: "thumbnails", concurrencyLimit: 4 });
export const thumbnail = task({
  id: "make-thumbnail",
  queue: narrow,
  run: async ({ n }: { n: number }) => {
    const start = Date.now();
    await sleep(150);
    return { n, start, end: Date.now() };
  },
});
export const gallery = task({
  id: "make-gallery",
  run: async ({ count }: { count: number }) => {
    const { runs } = await thumbnail.batchTriggerAndWait(Array.from({ length: count }, (_, n) => ({ payload: { n } })));
    const spans = runs.map((run) => (run.ok ? run.output : { n: -1, start: 0, end: 0 }));
    const most = Math.max(...spans.map((a) => spans.filter((b) => b.start <= a.start && a.start < b.end).length));
    return { order: spans.map(({ n }) => n), withinLimit: most <= 4, most };
  },
});

// 3. One customer's jobs one at a time, two customers side by side.
export const sync = task({
  id: "sync-customer",
  queue: { concurrencyLimit: 1 },
  run: async ({ customer, n }: { customer: string; n: number }) => {
    const start = Date.now();
    await sleep(400);
    return { customer, n, start, end: Date.now() };
  },
});

// 4. The life of a run: what is called around it, and in which order.
export const life = task({
  id: "tells-its-life",
  retry: { maxAttempts: 2, minTimeoutInMs: 100, maxTimeoutInMs: 100 },
  onStartAttempt: async ({ ctx }) => void say(`attempt ${ctx.attempt.number}`),
  onSuccess: async () => void say("success"),
  onFailure: async ({ error }) => void say(`failure ${(error as Error).message}`),
  onComplete: async ({ result }) => void say(`complete ${result.ok}`),
  cleanup: async () => void say("cleanup"),
  catchError: async ({ error }): Promise<{ skipRetrying: true } | undefined> => {
    say(`caught ${(error as Error).message}`);
    return (error as Error).message.startsWith("never") ? { skipRetrying: true } : undefined;
  },
  run: async ({ mode }: { mode: "well" | "second" | "never" }, { ctx }) => {
    if (mode === "never" || (mode === "second" && ctx.attempt.number === 1)) throw new Error(`${mode} time`);
    return { mode, attempt: ctx.attempt.number };
  },
});

// 5. Values JSON alone would lose.
export const values = task({
  id: "keeps-values",
  run: async (payload: any) => {
    logger.info("a text with \u0000 in it", { text: payload.text });
    return { ...payload, kinds: [payload.when instanceof Date, payload.map instanceof Map, payload.set instanceof Set, typeof payload.big, payload.url instanceof URL, payload.nothing === undefined && "nothing" in payload] };
  },
});

// 6. A payload that is checked, and changed, by its schema.
export const checked = schemaTask({
  id: "checks-payload",
  schema: (value: unknown) => {
    const { email, age = 18 } = value as { email?: unknown; age?: number };
    if (typeof email !== "string" || !email.includes("@")) throw new Error("not an email");
    return { email: email.toLowerCase(), age };
  },
  run: async (payload) => payload,
});

// 7. Three levels, each run telling the root what it did and adding to its counters.
export const leaf = task({
  id: "leaf",
  run: async ({ n }: { n: number }) => {
    metadata.root.increment("leaves", 1);
    metadata.parent.increment("sum", n);
    return n * n;
  },
});
export const branch = task({
  id: "branch",
  run: async ({ from }: { from: number }) => {
    const { runs } = await leaf.batchTriggerAndWait([0, 1, 2].map((i) => ({ payload: { n: from + i } })));
    await metadata.flush();
    return runs.reduce((sum, run) => sum + (run.ok ? run.output : 0), 0);
  },
});
export const tree = task({
  id: "tree",
  run: async () => {
    const { runs: [a, b] } = await batch.triggerByTaskAndWait([{ task: branch, payload: { from: 0 } }, { task: branch, payload: { from: 3 } }]);
    return { total: (a.ok ? a.output : 0) + (b.ok ? b.output : 0) };
  },
});

// 8. A run that is stopped with what it started, and says so.
export const longChild = task({ id: "long-child", run: async () => (await wait.for({ seconds: 50 }), "never") });
export const longParent = task({
  id: "long-parent",
  run: async (_: object, { signal }) => {
    const child = await longChild.trigger();
    metadata.set("child", child.id);
    await metadata.flush();
    await new Promise((done) => signal.addEventListener("abort", done));
    return "stopped";
  },
});

// 9. Too long, too big, and a wrong end.
export const tooLong = task({
  id: "takes-too-long",
  maxDuration: 5,
  retry: { maxAttempts: 1 },
  run: async () => {
    const end = Date.now() + 15_000;
    while (Date.now() < end) await sleep(50);
  },
});
export const big = task({ id: "big-values", run: async ({ text, size }: { text: string; size: number }) => ({ got: text.length, text: "y".repeat(size) }) });
export const reads = task({
  id: "reads-big",
  run: async () => {
    const { got, text } = await big.triggerAndWait({ text: "x".repeat(700_000), size: 800_000 }).unwrap();
    return { got, back: text.length };
  },
});

// 10. A child that fails, seen in the three ways the SDK gives.
export const breaks = task({ id: "breaks", retry: { maxAttempts: 1 }, run: async () => { throw new TypeError("broken inside"); } });
export const copes = task({
  id: "copes",
  run: async () => {
    const seen = await breaks.triggerAndWait(undefined);
    const thrown = await breaks.triggerAndWait(undefined).unwrap().then(() => "no", (error) => [error.name, (error.cause as Error)?.message]);
    return { ok: seen.ok, error: seen.ok ? null : [(seen.error as Error).name, (seen.error as Error).message], thrown };
  },
});

// 11. The same work asked again from inside runs that are tried again.
export const letter = task({ id: "send-letter", run: async ({ to }: { to: string }) => ({ to, at: Math.random() }) });
export const campaign = task({
  id: "campaign",
  retry: { maxAttempts: 3, minTimeoutInMs: 100, maxTimeoutInMs: 100 },
  run: async ({ people }: { people: string[] }, { ctx }) => {
    const sent: string[] = [];
    for (const to of people) sent.push((await letter.trigger({ to }, { idempotencyKey: await idempotencyKeys.create(to) })).id);
    say(sent.join(","));
    await metadata.flush();
    if (ctx.attempt.number < 3) throw new Error("again");
    return { sent };
  },
});

// 12. A run that sees other runs, tags itself and waits for one.
export const watcher = task({
  id: "watches",
  run: async ({ mark }: { mark: string }) => {
    await tags.add(["seen", mark]);
    const handle = await tasks.trigger<typeof letter>("send-letter", { to: "z" }, { tags: [mark] });
    const done = await runs.poll(handle, { pollIntervalMs: 200 });
    logger.info("one letter went", { id: handle.id });
    return { status: done.status, to: done.output?.to };
  },
});

// 13. Debounced work: the search index is built once for a burst of changes, with the last one.
export const index = task({ id: "build-index", run: async (payload: { change: number }) => payload });

// 14. Order by importance on a queue of one.
export const important = task({ id: "by-importance", queue: { concurrencyLimit: 1 }, run: async ({ name, ms = 100 }: { name: string; ms?: number }) => { const at = Date.now(); await sleep(ms); return { name, at }; } });

// 15. Waits of each kind, one after the other.
export const waits = task({
  id: "waits-each-way",
  run: async () => {
    const start = Date.now();
    await wait.for({ seconds: 1 });
    const first = Date.now() - start;
    await wait.until({ date: new Date(Date.now() + 1_000) });
    const token = await wait.createToken({ timeout: "2s" });
    const none = await wait.forToken(token.id);
    const ready = await wait.createToken({ timeout: "1m" });
    await wait.completeToken(ready, { by: "myself" });
    const known = await wait.forToken<{ by: string }>(ready.id);
    return { waited: first >= 950 && first < 4_000, none: none.ok, known: known.ok ? known.output : null };
  },
});
