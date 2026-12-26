// Following runs live, as the SDK and the React hooks do it: long polls that answer in the protocol of Electric's shapes.
import { ApiClient } from "@trigger.dev/core/v3";
import { expect, test } from "bun:test";
import { TARGET } from "./target.ts";
import { call, must, startWorker, type Task } from "./worker.ts";

const it = (name: string, body: () => Promise<void>) => test.concurrent(name, body, 60_000);
const TASKS: Task[] = [{ id: "a" }];

type Poll = { status: number; body: any; offset: string; handle: string; cursor: string; schema: string; headers: Headers; ms: number };
/** One request of the feed at `path`, going on from the answer before it. */
async function poll(key: string, path: string, after?: Poll): Promise<Poll> {
  const url = new URL(`/realtime/v1/${path}`, TARGET.url);
  url.searchParams.set("offset", after?.offset ?? "-1");
  if (after) {
    url.searchParams.set("handle", after.handle);
    url.searchParams.set("live", "true");
    url.searchParams.set("cursor", after.cursor);
  }
  const started = Date.now();
  const res = await fetch(url, { headers: { authorization: `Bearer ${key}`, "x-trigger-api-version": "2025-07-16", "x-trigger-electric-version": "1.0.0-beta.1" } });
  const text = await res.text();
  const header = (name: string) => res.headers.get(`electric-${name}`) ?? "";
  return { status: res.status, body: JSON.parse(text), offset: header("offset"), handle: header("handle"), cursor: header("cursor"), schema: header("schema"), headers: res.headers, ms: Date.now() - started };
}
const UP_TO_DATE = { headers: { control: "up-to-date" } };
const rows = (p: Poll) => p.body.filter((m: any) => m.value).map((m: any) => ({ ...m.value, operation: m.headers.operation }));
/** A feed followed from its start: the newest row of each run it told of. */
class Feed {
  seen = new Map<string, any>();
  at?: Poll;
  constructor(readonly key: string, readonly path: string) {}
  async until(wanted: (seen: Map<string, any>) => boolean) {
    while (!wanted(this.seen)) {
      this.at = await poll(this.key, this.path, this.at);
      for (const row of rows(this.at)) this.seen.set(row.friendlyId, row);
    }
    return this.at!;
  }
}

it("the first answer is the run as it is, in columns", async () => {
  const w = await startWorker(TASKS);
  const id = await w.trigger("a", { tags: ["x", 'say "hi"'], metadata: { m: 1 }, ttl: "1h" }, { n: 1 });
  const first = await poll(w.key, `runs/${id}`);
  expect(first).toMatchObject({ status: 200, offset: expect.stringMatching(/^\d+_\d+$/), handle: expect.stringMatching(/./) });
  const stamp = expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}$/);
  const internal = first.body[0].value.id;
  expect(first.body).toEqual([
    {
      key: `"public"."TaskRun"/"${internal}"`,
      value: {
        id: expect.any(String), taskIdentifier: "a", friendlyId: id, status: "PENDING", number: expect.stringMatching(/^\d+$/), isTest: "f",
        createdAt: stamp, updatedAt: stamp, queuedAt: stamp, startedAt: null, delayUntil: null, expiredAt: null, completedAt: null,
        usageDurationMs: "0", costInCents: "0", baseCostInCents: "0", ttl: "1h", payload: '{"n":1}', payloadType: "application/json",
        metadata: '{"m":1}', metadataType: "application/json", output: null, outputType: "application/json", runTags: '{"x","say \\"hi\\""}', error: null, realtimeStreams: "{}",
      },
      headers: { operation: "insert" },
    },
    UP_TO_DATE,
  ]);
  const schema = JSON.parse(first.schema);
  expect(schema).toMatchObject({ id: { type: "text" }, createdAt: { type: "timestamp" }, isTest: { type: "bool" }, number: { type: "int4" }, costInCents: { type: "float8" }, error: { type: "jsonb" }, runTags: { type: "text", dims: 1 } });
  expect(Object.keys(schema).toSorted()).toEqual(Object.keys(first.body[0].value).toSorted());
  // A page of another site reads the headers too.
  const seen = await fetch(new URL(`/realtime/v1/runs/${id}?offset=-1`, TARGET.url), { headers: { authorization: `Bearer ${w.key}`, origin: "https://shop.example" } });
  expect(seen.headers.get("access-control-allow-origin")).toBeOneOf(["*", "https://shop.example"]);
  expect(seen.headers.get("access-control-expose-headers")).toBeString();
});

it("a live poll waits for the next change, and tells it at once", async () => {
  const w = await startWorker(TASKS);
  const id = await w.trigger("a");
  const { snapshot } = await w.begin(id);
  const first = await poll(w.key, `runs/${id}`);
  const waiting = poll(w.key, `runs/${id}`, first);
  await Bun.sleep(1500);
  const ended = Date.now();
  await w.done(id, snapshot, { ok: 1 });
  const change = await waiting;
  expect(change.ms).toBeGreaterThan(1400);
  expect(Date.now() - ended).toBeLessThan(1000);
  expect(change).toMatchObject({ status: 200, handle: first.handle, cursor: expect.stringMatching(/./) });
  expect(change.offset).not.toBe(first.offset);
  expect(rows(change)).toMatchObject([{ operation: "update", friendlyId: id, status: "COMPLETED_SUCCESSFULLY", output: '{"ok":1}' }]);
  expect(change.body.at(-1)).toEqual(UP_TO_DATE);
});

it("with nothing new, a live poll ends empty after a while", async () => {
  const w = await startWorker(TASKS);
  const id = await w.trigger("a");
  const first = await poll(w.key, `runs/${id}`);
  const nothing = await poll(w.key, `runs/${id}`, first);
  expect(nothing).toMatchObject({ status: 200, body: [UP_TO_DATE], offset: first.offset, handle: first.handle });
  expect(nothing.ms).toBeGreaterThan(5_000);
  expect(nothing.ms).toBeLessThan(40_000);
});

it("a change between two polls is not lost", async () => {
  const w = await startWorker(TASKS);
  const id = await w.trigger("a");
  const feed = new Feed(w.key, `runs/${id}`);
  await feed.until((seen) => seen.has(id));
  const { snapshot } = await w.begin(id);
  await w.done(id, snapshot);
  const change = await feed.until((seen) => seen.get(id).status === "COMPLETED_SUCCESSFULLY");
  expect(change.ms).toBeLessThan(5_000);
});

it("columns can be left out, but not the ones that name the run", async () => {
  const w = await startWorker(TASKS);
  const id = await w.trigger("a");
  const { body, schema } = await poll(w.key, `runs/${id}?skipColumns=payload,output,metadata,status,id`);
  const kept = Object.keys(body[0].value);
  for (const name of ["payload", "output", "metadata"]) expect(kept).not.toContain(name);
  for (const name of ["id", "status", "friendlyId", "createdAt", "taskIdentifier", "payloadType"]) expect(kept).toContain(name);
  expect(Object.keys(JSON.parse(schema)).toSorted()).toEqual(kept.toSorted());
});

it("a feed is refused without a key of the run's environment", async () => {
  const [w, other] = await Promise.all([startWorker(TASKS), startWorker(TASKS)]);
  const id = await w.trigger("a");
  expect((await poll("tr_dev_wrong", `runs/${id}`)).status).toBe(401);
  expect((await poll(other.key, `runs/${id}`)).status).toBe(404);
  expect((await poll(w.key, "runs/run_unknown")).status).toBe(404);
  expect((await poll(other.key, "batches/batch_unknown")).status).toBe(404);
});

it("the SDK sees a run change its metadata, its tags and its state, to the end", async () => {
  const w = await startWorker(TASKS);
  const id = await w.trigger("a");
  const seen: any[] = [];
  const following = (async () => {
    for await (const run of new ApiClient(TARGET.url, w.key).subscribeToRun(id)) seen.push(run);
  })();
  const sees = (wanted: (run: any) => boolean) => w.until(async () => seen, (all) => all.some(wanted), 10_000);
  await sees((run) => run.isQueued);
  const { snapshot } = await w.begin(id);
  await sees((run) => run.isExecuting);
  await must(w.call("PUT", `/api/v1/runs/${id}/metadata`, { metadata: { step: 2 } }));
  await sees((run) => run.metadata?.step === 2);
  await must(w.call("POST", `/api/v1/runs/${id}/tags`, { tags: ["late"] }));
  await sees((run) => run.tags.includes("late"));
  await w.done(id, snapshot, { fine: true });
  await following;
  expect(seen.at(-1)).toMatchObject({ id, status: "COMPLETED", isCompleted: true, isSuccess: true, output: { fine: true }, tags: ["late"], metadata: { step: 2 }, finishedAt: expect.any(Date) });
});

it("the error of a failed run is told as the task threw it", async () => {
  const w = await startWorker(TASKS);
  const id = await w.trigger("a", { maxAttempts: 1 });
  const { snapshot } = await w.begin(id);
  await w.end(id, snapshot, { ok: false, error: { type: "BUILT_IN_ERROR", name: "TypeError", message: "no", stackTrace: "TypeError: no" } });
  let last: any;
  for await (const run of new ApiClient(TARGET.url, w.key).subscribeToRun(id)) last = run;
  expect(last).toMatchObject({ status: "FAILED", isFailed: true, error: { name: "TypeError", message: "no" } });
});

// The original lists runs from a copy that is a moment behind, so a run may come in a later answer than the first.
it("runs are followed by tag: those there, those that come and their changes", async () => {
  const w = await startWorker(TASKS);
  const mine = await w.trigger("a", { tags: ["red", "big"] });
  const blue = await w.trigger("a", { tags: ["blue"] });
  const feed = new Feed(w.key, "runs?tags=red");
  await feed.until((seen) => seen.has(mine));
  const waiting = feed.until((seen) => seen.size === 2);
  await Bun.sleep(500);
  const late = await w.trigger("a", { tags: ["red"] });
  await waiting;
  expect(feed.seen.has(late)).toBe(true);
  const { snapshot } = await w.begin(mine);
  await w.done(mine, snapshot);
  await feed.until((seen) => seen.get(mine).status === "COMPLETED_SUCCESSFULLY");
  expect(feed.seen.has(blue)).toBe(false);
  // Two tags: the runs that have both.
  const both = new Feed(w.key, "runs?tags=red,big");
  await both.until((seen) => seen.has(mine));
  expect(both.seen.size).toBe(1);
});

it("the runs of a batch are followed together", async () => {
  const w = await startWorker(TASKS);
  const { id } = await must(call("POST", "/api/v3/batches", w.key, { runCount: 2 }));
  const items = [0, 1].map((index) => JSON.stringify({ index, task: "a", payload: { index } })).join("\n");
  const sent = await fetch(new URL(`/api/v3/batches/${id}/items`, TARGET.url), { method: "POST", headers: { authorization: `Bearer ${w.key}`, "content-type": "application/x-ndjson" }, body: `${items}\n` });
  expect(sent.status).toBe(200);
  await w.trigger("a");
  const feed = new Feed(w.key, `batches/${id}`);
  await feed.until((seen) => seen.size === 2);
  const [one] = [...feed.seen.keys()];
  const { snapshot } = await w.begin(one!);
  await w.done(one!, snapshot);
  await feed.until((seen) => seen.get(one!).status === "COMPLETED_SUCCESSFULLY");
  expect(feed.seen.size).toBe(2);
});

it("useRealtimeRun shows a run from its start to its end", async () => {
  const w = await startWorker(TASKS);
  const id = await w.trigger("a");
  const page = Bun.spawn(["bun", "react-page.tsx", TARGET.url, w.key, id], { cwd: import.meta.dir, stdout: "pipe", stderr: "pipe" });
  const { snapshot } = await w.begin(id);
  await Bun.sleep(1500);
  await w.done(id, snapshot, { fine: true });
  const shown = (await new Response(page.stdout).text()).trim().split("\n");
  expect(shown[0]).toBe("loading");
  expect(shown).toContain("EXECUTING");
  expect(shown.at(-1)).toBe('COMPLETED {"fine":true}');
});
