// A long trace read in pages, and put together again by the original's own client. The official needs its
// spans in ClickHouse for it: OFFICIAL_SPANS=clickhouse_v2 official/up.sh
import { assembleRunTracePages, type RunTraceNode } from "@trigger.dev/core/v3";
import { expect, test } from "bun:test";
import { exporter, hex } from "./exporter.ts";
import { recorded } from "./recorded.ts";
import { startWorker, until } from "./worker.ts";

type Worker = Awaited<ReturnType<typeof startWorker>>;
type Page = Parameters<typeof assembleRunTracePages>[0][number] & { pagination: { next?: string } };

const it = (name: string, body: () => Promise<void>) => test.concurrent(name, body, 40_000);
const same = recorded("trace-pages");
const ask = (w: Worker, id: string, query: Record<string, string>) => w.call("GET", `/api/v1/runs/${id}/trace?${new URLSearchParams(query)}`);

async function pages(w: Worker, id: string, size: number) {
  const all: Page[] = [];
  for (let after: string | undefined; ; ) {
    const { status, body } = await ask(w, id, { "page[size]": String(size), ...(after && { "page[after]": after }) });
    expect(status).toBe(200);
    all.push({ ...body, data: body.data.map((span: any) => ({ ...span, startTime: new Date(span.startTime) })) });
    after = body.pagination.next;
    if (!after) return all;
  }
}
/** The pages once they hold so many spans: a server may store what it took a moment later. */
const whole = (w: Worker, id: string, spans: number, size = 1000) => until(() => pages(w, id, size), (all) => all.reduce((sum, page) => sum + page.data.length, 0) >= spans);
const outline = (span: RunTraceNode): unknown => [span.message, ...(["isError", "isPartial", "isCancelled"] as const).filter((name) => span[name]), ...span.children.map(outline)];

it("a page tells each span as it was sent", async () => {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("a");
  const out = await exporter(w, id);
  const [attempt, body, open] = [hex(8), hex(8), hex(8)];
  await out.spans({ id: attempt, parent: out.root, name: "Attempt 1", ms: 9 }, { id: body, parent: attempt, name: "run()", ms: 7, failed: true }, { id: open, parent: attempt, name: "still open", partial: true });
  await out.log(body, "looking", 9, { n: 1 });
  await out.log(body, "not found", 17);
  const [page] = await whole(w, id, 6);
  const names = new Map(page!.data.map((span) => [span.id, span.message]));
  const { duration, ...root } = page!.data.find((span) => span.id === out.root)!;
  expect(duration).toBe(0);
  expect(root.runId).toBe(id);
  same("spans", page!.data.map(({ id: _, runId, startTime, parentId, duration, ...span }) => ({ ...span, parent: names.get(parentId!) ?? null, ms: Math.round(duration / 1e6) })).toSorted((a, b) => (a.message < b.message ? -1 : 1)));
  expect(page!.pagination).toEqual({});
});

it("a long trace comes in pages that make the same tree", async () => {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("a");
  const out = await exporter(w, id);
  const attempt = hex(8);
  await out.spans({ id: attempt, parent: out.root, name: "Attempt 1", ms: 9 });
  // They all start at once, as in a loop: only their ids tell where a page ends.
  const spans = Array.from({ length: 2498 }, (_, n) => ({ id: hex(8), parent: attempt, name: `step ${n}` }));
  for (let at = 0; at < spans.length; at += 500) await out.spans(...spans.slice(at, at + 500));
  const all = await whole(w, id, 2500, 1);
  // No page is smaller than 1,000, whatever is asked.
  expect(all.map((page) => page.data.length)).toEqual([1000, 1000, 500]);
  expect((await pages(w, id, 100_000)).map((page) => page.data.length)).toEqual([2500]);
  const [root, ...others] = assembleRunTracePages(all);
  expect(others).toEqual([]);
  expect(root!.children[0]!.children.map((span) => span.message).toSorted()).toEqual(spans.map((span) => span.name).toSorted());
});

it("what ended the spans above ends those still open", async () => {
  const w = await startWorker([{ id: "a", retry: { maxAttempts: 2, outOfMemory: { machine: "large-1x" } } }]);
  const [lost, canceled] = [await w.trigger("a"), await w.trigger("a")];
  const outs = [await exporter(w, lost), await exporter(w, canceled)];
  for (const out of outs) {
    const attempt = hex(8);
    await out.spans({ id: attempt, parent: out.root, name: "Attempt 1", partial: true }, { id: hex(8), parent: attempt, name: "run()", partial: true });
  }
  await w.end(lost, outs[0]!.snapshot, { ok: false, error: { type: "INTERNAL_ERROR", code: "TASK_PROCESS_OOM_KILLED", message: "out" } });
  await w.call("POST", `/api/v2/runs/${canceled}/cancel`);
  await w.end(canceled, (await w.latest(canceled)).snapshot.friendlyId, { ok: false, error: { type: "INTERNAL_ERROR", code: "TASK_RUN_CANCELLED" } });
  const [failed] = await until(() => pages(w, lost, 1000), ([page]) => page!.attemptFailures.length > 0);
  expect(failed!.attemptFailures).toEqual([{ spanId: outs[0]!.root, attemptNumber: 1, runId: lost }]);
  same("lost", assembleRunTracePages([failed!]).map(outline));
  const ended = await until(() => pages(w, canceled, 1000), ([page]) => page!.data.some((span) => span.isCancelled));
  same("canceled", assembleRunTracePages(ended).map(outline));
});

it("a page that cannot be is refused", async () => {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("a");
  const cursor = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const wrong: Record<string, Record<string, string>> = {
    "no number": { "page[size]": "x" }, zero: { "page[size]": "0" }, "no cursor": { "page[after]": "x" }, "a cursor of nothing": { "page[after]": "" }, "a cursor with no span": { "page[after]": cursor({ t: "1", s: "" }) },
    "a time too large": { "page[after]": cursor({ t: "9223372036854775808", s: "a" }) },
  };
  same("refused", Object.fromEntries(await Promise.all(Object.entries(wrong).map(async ([name, query]) => [name, await ask(w, id, query)]))));
  expect((await ask(w, "run_nope", { "page[size]": "x" })).status).toBe(404);
  // Past the end there is nothing, which is no error.
  expect(await ask(w, id, { "page[after]": cursor({ t: "9223372036854775807", s: "z" }) })).toEqual({ status: 200, body: { data: [], attemptFailures: [], pagination: {} } });
});
