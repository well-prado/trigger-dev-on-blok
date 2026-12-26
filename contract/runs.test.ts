// What a project on the official SDK and CLI relies on, checked from the outside. The official server
// must pass every test before a failure on ours means anything. `trigger dev` runs the tasks; with RUNNER=supervisor
// the deployed version does, in containers, once the example is deployed to production.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { auth, configure, queues, runs, schedules, tasks, wait } from "@trigger.dev/sdk";
import { startDev } from "./dev.ts";
import { TARGET, account } from "./target.ts";
import type * as example from "./example/src/tasks.ts";

const deployed = process.env.RUNNER === "supervisor";
const { devKey, prodKey } = account();
let dev: Awaited<ReturnType<typeof startDev>> | undefined;

beforeAll(async () => {
  configure({ baseURL: TARGET.url, accessToken: deployed ? prodKey : devKey });
  if (!deployed) dev = await startDev();
}, 70_000);
afterAll(async () => dev?.stop());

const finished = (id: string) => runs.poll(id, { pollIntervalMs: 250 });
const it = (name: string, body: () => Promise<void>) => test.concurrent(name, body, deployed ? 110_000 : 60_000);

it("a run gives back its output, tags and attempt count", async () => {
  const handle = await tasks.trigger<typeof example.echo>("echo", { hello: "BLOK" }, { tags: ["contract", "echo"] });
  expect(handle.id).toMatch(/^run_[a-z0-9]+$/);
  expect(handle.publicAccessToken).toBeString();
  const run = await finished(handle.id);
  expect(run.status).toBe("COMPLETED");
  expect(run.output).toEqual({ echoed: { hello: "BLOK" } });
  expect(run.tags.toSorted()).toEqual(["contract", "echo"]);
  expect(run.attemptCount).toBe(1);
});

it("the items sent to a buffered task run together, and one window can run again", async () => {
  const { id } = await finished((await tasks.trigger("fills-windows", {})).id);
  let all: string[] = [];
  for (let i = 0; i < 60 && all.length < 2; i++) {
    await Bun.sleep(500);
    all = (await runs.list({ taskIdentifier: "in-windows", tag: id })).data.map((run) => run.id);
  }
  const windows = await Promise.all(all.map(finished));
  expect(windows.map((run) => run.output.all).toSorted((a, b) => a[0] - b[0])).toEqual([[1, 2, 3], [4]]);
  expect(windows.every((run) => run.output.dates)).toBe(true);
  const again = await runs.replay(all[0]!, { payload: [{ at: new Date(), n: 9 }] });
  expect((await finished(again.id)).output).toEqual({ all: [9], dates: true });
});

it("a failing attempt is tried again until it works", async () => {
  const run = await finished((await tasks.trigger("fails-twice", {})).id);
  expect(run.status).toBe("COMPLETED");
  expect(run.output).toEqual({ attempts: 3 });
});

it("a run out of attempts fails with the error of the task", async () => {
  const run = await finished((await tasks.trigger("always-fails", {})).id);
  expect(run.status).toBe("FAILED");
  expect(run.error).toMatchObject({ name: "TypeError", message: "it never works" });
});

it("a parent waits for its child and sees a failed one", async () => {
  const run = await finished((await tasks.trigger("parent", { value: 7 })).id);
  expect(run.output).toEqual({ child: { echoed: { value: 7 } }, failedOk: false });
  const full = await runs.retrieve(run.id);
  expect(full.relatedRuns.children?.length).toBe(2);
});

it("a batch gives its outputs back in the order of its items", async () => {
  const run = await finished((await tasks.trigger("fan-out", { count: 5 })).id);
  expect(run.output).toEqual({ outputs: [0, 1, 2, 3, 4].map((i) => ({ echoed: { i } })) });
});

it("a batch from outside starts every item", async () => {
  const batch = await tasks.batchTrigger("echo", Array.from({ length: 20 }, (_, n) => ({ payload: { n } })));
  expect(batch.batchId).toMatch(/^batch_/);
  expect(batch.runCount).toBe(20);
});

it("wait.for holds the run for the time asked", async () => {
  const run = await finished((await tasks.trigger("sleeps", { seconds: 2 })).id);
  expect(run.status).toBe("COMPLETED");
  expect((run.output as { waitedMs: number }).waitedMs).toBeGreaterThanOrEqual(1_900);
});

it("a run waiting for a token goes on with what completed it", async () => {
  const token = await wait.createToken({ timeout: "1m" });
  const handle = await tasks.trigger("waits-for-token", { tokenId: token.id });
  await wait.completeToken(token.id, { approved: true });
  expect((await finished(handle.id)).output).toEqual({ approved: true });
});

it("a token nobody completes times out", async () => {
  const token = await wait.createToken({ timeout: "2s" });
  const run = await finished((await tasks.trigger("waits-for-token", { tokenId: token.id })).id);
  expect(run.output).toEqual({ timedOut: true });
});

it("metadata a run reports is readable from outside", async () => {
  const run = await finished((await tasks.trigger("reports-progress", {})).id);
  expect((await runs.retrieve(run.id)).metadata).toEqual({ step: 1, count: 2 });
});

it("ten simultaneous triggers with one idempotency key make one run", async () => {
  const idempotencyKey = `once-${crypto.randomUUID()}`;
  const handles = await Promise.all(Array.from({ length: 10 }, () => tasks.trigger("echo", {}, { idempotencyKey })));
  expect(new Set(handles.map((h) => h.id)).size).toBe(1);
});

it("an idempotency key made inside a run holds inside it", async () => {
  expect((await finished((await tasks.trigger("once-per-key", {})).id)).output).toEqual({ sameRun: true });
});

it("a delayed run starts after its delay", async () => {
  const handle = await tasks.trigger("echo", {}, { delay: "3s" });
  expect((await runs.retrieve(handle.id)).status).toBe("DELAYED");
  const run = await finished(handle.id);
  expect(run.startedAt!.getTime() - run.createdAt.getTime()).toBeGreaterThanOrEqual(2_900);
});

it("a queue with a limit of one never overlaps its runs", async () => {
  const handles = await Promise.all([1, 2, 3].map(() => tasks.trigger<typeof example.exclusive>("exclusive", { ms: 500 })));
  const spans = (await Promise.all(handles.map((h) => finished(h.id)))).map((r) => r.output as { start: number; end: number });
  spans.sort((a, b) => a.start - b.start);
  expect(spans[1]!.start).toBeGreaterThanOrEqual(spans[0]!.end);
  expect(spans[2]!.start).toBeGreaterThanOrEqual(spans[1]!.end);
  expect((await queues.retrieve({ type: "custom", name: "one-at-a-time" })).concurrencyLimit).toBe(1);
});

it("a running run can be cancelled", async () => {
  const handle = await tasks.trigger("slow", {});
  while ((await runs.retrieve(handle.id)).status !== "EXECUTING") await Bun.sleep(200);
  await runs.cancel(handle.id);
  expect((await finished(handle.id)).status).toBe("CANCELED");
});

it("a finished run can be replayed with its payload", async () => {
  const first = await finished((await tasks.trigger("echo", { again: true })).id);
  const replay = await runs.replay(first.id);
  expect(replay.id).not.toBe(first.id);
  expect((await finished(replay.id)).output).toEqual({ echoed: { again: true } });
});

it("a run can be followed live until it ends", async () => {
  const handle = await tasks.trigger("sleeps", { seconds: 1 });
  const seen: string[] = [];
  for await (const run of runs.subscribeToRun(handle.id)) seen.push(run.status);
  expect(seen.at(-1)).toBe("COMPLETED");
  expect(seen.length).toBeGreaterThan(1);
});

it("a public token reads only the runs in its scope", async () => {
  const [mine, other] = await Promise.all([tasks.trigger("echo", { n: 1 }), tasks.trigger("echo", { n: 2 })]);
  const token = await auth.createPublicToken({ scopes: { read: { runs: [mine.id] } } });
  const read = (id: string) => fetch(`${TARGET.url}/api/v3/runs/${id}`, { headers: { authorization: `Bearer ${token}` } });
  expect((await read(mine.id)).status).toBe(200);
  expect((await read(other.id)).status).toBe(403);
});

it("a schedule made through the API can be read, paused and deleted", async () => {
  const deduplicationKey = `contract-${crypto.randomUUID()}`;
  const make = () => schedules.create({ task: "on-schedule", cron: "0 9 * * 1", timezone: "America/Sao_Paulo", externalId: "acme", deduplicationKey });
  const made = await make();
  expect((await make()).id).toBe(made.id);
  expect(made.nextRun).toBeInstanceOf(Date);
  const inBrasilia = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", weekday: "short", hour: "2-digit", minute: "2-digit" });
  expect(inBrasilia.format(made.nextRun!)).toBe("Mon 09:00");
  expect((await schedules.deactivate(made.id)).active).toBe(false);
  await schedules.del(made.id);
  const gone = await schedules.retrieve(made.id).then(() => null, (error: { status: number }) => error.status);
  expect(gone).toBe(404);
});

it("a wrong key and an unknown run are refused", async () => {
  const get = (key: string, id: string) => fetch(`${TARGET.url}/api/v3/runs/${id}`, { headers: { authorization: `Bearer ${key}` } });
  expect((await get("tr_dev_wrong", "run_nothing")).status).toBe(401);
  expect((await get(devKey, "run_nothing")).status).toBe(404);
});
