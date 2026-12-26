// Runs of deployed code, as the official supervisor and the runners it starts see them.
import { expect, test } from "bun:test";
import { deployer } from "./deployer.ts";
import { ok, platform, supervisor as s } from "./supervisor.ts";
import { startWorker, until } from "./worker.ts";

const it = (name: string, body: () => Promise<void>) => test.concurrent(name, body, 90_000);
const ERROR = { type: "BUILT_IN_ERROR", name: "Error", message: "boom", stackTrace: "" };
const CHECKPOINT = { type: "KUBERNETES", location: "registry.example.com/checkpoints/1", imageRef: "registry.example.com/checkpoints/1:a", reason: "WAIT" };
const DIGEST = `sha256:${"b2".repeat(32)}`;

/** A run that waits for a token, at the snapshot that says so. */
async function waitingRun() {
  const d = await deployer();
  await d.deploy([{ id: "a" }]);
  const id = await d.trigger("a");
  await s.begin(id);
  const token = (await d.call("POST", "/api/v1/waitpoints/tokens", {}, d.secretKey)).body;
  await ok(d.call("POST", `/engine/v1/runs/${id}/waitpoints/tokens/${token.id}/wait`, {}, d.secretKey));
  const { snapshot } = await s.latest(id);
  expect(snapshot.executionStatus).toBe("EXECUTING_WITH_WAITPOINTS");
  return { d, id, snapshot: snapshot.friendlyId as string, complete: () => ok(d.call("POST", `/api/v1/waitpoints/tokens/${token.id}/complete`, { data: { yes: true } }, d.secretKey)), token };
}

it("only a supervisor's token opens its routes", async () => {
  const d = await deployer();
  for (const key of [d.secretKey, d.pat, `tr_wgt_${"a".repeat(40)}`]) {
    expect((await platform("POST", "/dequeue", {}, key)).status).toBe(401);
    expect((await platform("POST", "/connect", { metadata: {} }, key)).status).toBe(401);
  }
  expect((await platform("POST", "/connect", { metadata: { workerVersion: "4.9.10" } })).body).toEqual({ ok: true, workerGroup: { type: "MANAGED", name: expect.any(String) } });
  expect((await platform("POST", "/heartbeat", { cpu: { used: 1, available: 1 }, memory: { used: 1, available: 1 }, tasks: [] })).body).toEqual({ ok: true });
});

it("a deployed run is taken with its image, started with its variables and completed", async () => {
  const d = await deployer();
  const { id: deployment, version, shortCode } = await d.deploy([{ id: "a", machine: { preset: "small-2x" } }], { imageDigest: DIGEST });
  const { id: envId } = (await s.take(await d.trigger("a"))).environment;
  const id = await d.trigger("a", { tags: ["x"] });
  const { message, started, snapshot } = await s.begin(id);
  expect(message.image).toMatch(new RegExp(`/${d.projectRef}:${version}\\.production\\.${shortCode}@${DIGEST}$`));
  expect(message).toMatchObject({
    version: "1", snapshot: { executionStatus: "PENDING_EXECUTING" }, completedWaitpoints: [], backgroundWorker: { version }, deployment: { friendlyId: deployment, imagePlatform: "linux/amd64" },
    run: { friendlyId: id, attemptNumber: 1, isTest: false, isReplay: false, machine: { name: "small-2x", cpu: 1, memory: 1 } }, environment: { id: envId, type: "PRODUCTION" },
  });
  expect(message.checkpoint).toBeUndefined();
  expect(started).toMatchObject({ run: { attemptNumber: 1, status: "EXECUTING" }, snapshot: { executionStatus: "EXECUTING" }, execution: { run: { id, tags: ["x"], version }, environment: { slug: "prod", type: "PRODUCTION" }, deployment: { id: deployment, version, shortCode } } });
  expect(started.envVars).toMatchObject({ TRIGGER_SECRET_KEY: d.secretKey, TRIGGER_MACHINE_PRESET: "small-2x", TRIGGER_JWT: expect.any(String), TRIGGER_API_URL: expect.any(String) });
  expect(started.envVars.TRIGGER_RUN_TOKEN).toBeUndefined();
  expect((await s.on(id, snapshot, "heartbeat", {})).body).toEqual({ ok: true });
  expect((await s.done(id, snapshot, { m: 2 })).body.result).toMatchObject({ attemptStatus: "RUN_FINISHED", run: { status: "COMPLETED_SUCCESSFULLY" }, snapshot: { executionStatus: "FINISHED" } });
  expect(await d.run(id)).toMatchObject({ status: "COMPLETED", output: { m: 2 }, attemptCount: 1, version });
});

it("a run of `trigger dev` is not given to a supervisor", async () => {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("a");
  await s.takeAll();
  expect(s.took(id)).toBe(false);
  expect((await w.take(id)).run.friendlyId).toBe(id);
});

it("a supervisor that asks with nothing ready is answered when a run is", async () => {
  const d = await deployer();
  await d.deploy([{ id: "a" }]);
  await s.takeAll();
  // It asks for a run nobody has, and so keeps all it is given, this one too.
  const taking = s.take("run_none", 9_000).catch(() => null);
  await Bun.sleep(1000);
  const from = Date.now();
  const id = await d.trigger("a");
  while (!s.took(id) && Date.now() - from < 8000) await Bun.sleep(20);
  expect(Date.now() - from).toBeLessThan(2000);
  await taking;
  await s.begin(id);
});

it("one run is handed out once, and only one of two starts gets it", async () => {
  const d = await deployer();
  await d.deploy([{ id: "a" }]);
  const id = await d.trigger("a");
  const { snapshot } = await s.take(id);
  const starts = await Promise.all([s.start(id, snapshot.friendlyId), s.start(id, snapshot.friendlyId)]);
  expect(starts.filter(({ status }) => status === 200).length).toBe(1);
  await s.takeAll();
  expect(s.took(id)).toBe(false);
});

it("a failed attempt goes on in the same runner, or back to the queue", async () => {
  const d = await deployer();
  await d.deploy([{ id: "a" }]);
  const id = await d.trigger("a");
  const { snapshot } = await s.begin(id);
  const soon = (delay: number) => ({ ok: false, error: ERROR, retry: { timestamp: Date.now() + delay, delay } });
  expect((await s.end(id, snapshot, soon(10))).body.result.attemptStatus).toBe("RETRY_IMMEDIATELY");
  const second = await ok(s.start(id, (await s.latest(id)).snapshot.friendlyId));
  expect(second.run.attemptNumber).toBe(2);
  expect((await s.end(id, second.snapshot.friendlyId, soon(60_000))).body.result.attemptStatus).toBe("RETRY_QUEUED");
  expect((await d.run(id)).status).toBe("QUEUED");
  expect((await s.done(id, second.snapshot.friendlyId)).status).toBeGreaterThanOrEqual(400);
});

it("a runner reads the snapshots it has not seen", async () => {
  const d = await deployer();
  await d.deploy([{ id: "a" }]);
  const id = await d.trigger("a");
  const { message, snapshot } = await s.begin(id);
  const names = async (from: string) => (await s.since(id, from)).body.snapshots.map((x: any) => x.snapshot.executionStatus);
  expect(await names(message.snapshot.friendlyId)).toEqual(["EXECUTING"]);
  expect(await names(snapshot)).toEqual([]);
  await d.call("POST", `/api/v2/runs/${id}/cancel`, {}, d.secretKey);
  const { snapshots } = (await s.since(id, message.snapshot.friendlyId)).body;
  expect(snapshots).toMatchObject([{ version: "1", snapshot: { friendlyId: snapshot }, run: { friendlyId: id }, completedWaitpoints: [] }, { snapshot: { executionStatus: "PENDING_CANCEL" }, run: { friendlyId: id, status: "CANCELED" } }]);
  expect((await s.since(id, "snapshot_cmy1peko0053x3smoaharj5yt")).status).toBe(404);
});

it("a waiting run gives its runner back, and goes on in another when the wait ends", async () => {
  const { d, id, snapshot, complete, token } = await waitingRun();
  expect((await s.on(id, snapshot, "suspend", { success: true, checkpoint: CHECKPOINT })).body).toEqual({ ok: true });
  expect((await s.latest(id)).snapshot.executionStatus).toBe("SUSPENDED");
  expect((await d.run(id)).status).toBe("WAITING");
  await s.takeAll();
  expect(s.took(id)).toBe(false);

  await complete();
  const message = await s.take(id);
  expect(message).toMatchObject({ checkpoint: CHECKPOINT, snapshot: { executionStatus: "PENDING_EXECUTING" }, completedWaitpoints: [{ friendlyId: token.id, type: "MANUAL" }] });
  const at = message.snapshot.friendlyId;
  const gone = await s.on(id, at, "continue", undefined, "GET");
  expect(gone).toMatchObject({ status: 200, body: { snapshot: { executionStatus: "EXECUTING" }, run: { status: "EXECUTING", attemptNumber: 1 }, executionData: { completedWaitpoints: [{ friendlyId: token.id, output: '{"yes":true}' }] } } });
  // Its answer was lost: asked again, it is the same.
  expect((await s.on(id, at, "continue", undefined, "GET")).body.snapshot.friendlyId).toBe(gone.body.snapshot.friendlyId);
  expect((await s.since(id, at)).body.snapshots).toMatchObject([{ snapshot: { friendlyId: gone.body.snapshot.friendlyId }, completedWaitpoints: [{ friendlyId: token.id }] }]);
  expect((await s.done(id, gone.body.snapshot.friendlyId, "went on")).status).toBe(200);
  expect(await d.run(id)).toMatchObject({ status: "COMPLETED", output: "went on", attemptCount: 1 });
  expect((await s.on(id, at, "continue", undefined, "GET")).status).toBe(422);
});

it("a checkpoint that comes after the wait ended is not used", async () => {
  const { id, snapshot, complete } = await waitingRun();
  await complete();
  await until(() => s.latest(id), (e) => e.snapshot.executionStatus === "EXECUTING");
  const { body } = await s.on(id, snapshot, "suspend", { success: true, checkpoint: CHECKPOINT });
  expect(body).toEqual({ ok: true, discarded: { error: "Not the latest snapshot" } });
  expect((await s.latest(id)).snapshot.executionStatus).toBe("EXECUTING");
});

it("a checkpoint that could not be made leaves the run waiting", async () => {
  const { id, snapshot } = await waitingRun();
  expect((await s.on(id, snapshot, "suspend/preflight")).body).toMatchObject({ ok: true });
  expect((await s.on(id, snapshot, "suspend", { success: false, error: "no disk" })).body).toEqual({ ok: true });
  expect((await s.latest(id)).snapshot.friendlyId).toBe(snapshot);
});

it("a run given back before it started is taken again", async () => {
  const d = await deployer();
  await d.deploy([{ id: "a" }]);
  const id = await d.trigger("a");
  const at = (await s.take(id)).snapshot.friendlyId;
  expect(await s.on(id, at, "release", { reason: "no room" })).toMatchObject({ status: 200, body: { ok: true, requeued: true } });
  // The tests ask for runs at the same time, so it may be handed out again already.
  expect((await s.latest(id)).snapshot.friendlyId).not.toBe(at);
  const late = await s.on(id, at, "release", { reason: "no room" });
  expect(late.status).toBe(409);
  expect(late.headers.get("x-should-retry")).toBe("false");
  const { snapshot, started } = await s.begin(id);
  expect(started.run.attemptNumber).toBe(1);
  expect((await s.on(id, snapshot, "release", { reason: "late" })).status).toBe(409);
  expect((await s.done(id, snapshot)).status).toBe(200);
});

it("a checkpoint that cannot be restored is tried again, then lost with its attempt", async () => {
  const { d, id, snapshot, complete, token } = await waitingRun();
  await s.on(id, snapshot, "suspend", { success: true, checkpoint: CHECKPOINT });
  await complete();
  const first = await s.take(id);
  expect((await s.on(id, first.snapshot.friendlyId, "restore-outcome", { outcome: "requeue", reason: "pull" })).body).toEqual({ ok: true });
  const second = await s.take(id);
  expect(second).toMatchObject({ checkpoint: CHECKPOINT, completedWaitpoints: [{ friendlyId: token.id }] });
  expect((await s.on(id, second.snapshot.friendlyId, "restore-outcome", { outcome: "fail", reason: "corrupt" })).body).toEqual({ ok: true });
  const late = await s.on(id, second.snapshot.friendlyId, "restore-outcome", { outcome: "fail", reason: "corrupt" });
  expect(late).toMatchObject({ status: 409, body: { latestExecutionStatus: expect.any(String) } });
  const third = await s.take(id);
  expect(third.checkpoint).toBeUndefined();
  expect(third.run.attemptNumber).toBe(2);
  const { snapshot: at } = await ok(s.start(id, third.snapshot.friendlyId));
  expect((await s.done(id, at.friendlyId, "anew")).status).toBe(200);
  expect(await d.run(id)).toMatchObject({ status: "COMPLETED", output: "anew", attemptCount: 2 });
});

it("news of a run comes at once to a runner that asked for it before", async () => {
  if (process.env.TARGET !== "blok") return; // The official platform answers at once, and its supervisor tells the runner over a socket.
  const { d, id, snapshot, complete } = await waitingRun();
  const ask = async (from: string) => {
    const begun = Date.now();
    const { body } = await s.since(id, from);
    return { states: body.snapshots.map((x: any) => x.snapshot.executionStatus), at: body.snapshots.at(-1)?.snapshot.friendlyId, took: Date.now() - begun };
  };
  const end = ask(snapshot);
  await Bun.sleep(1_500);
  await complete();
  const { states, at, took } = await end;
  expect(states).toEqual(["EXECUTING"]);
  expect(took).toBeWithin(1_500, 3_000);

  // What the runner did itself is not news: it would take its own next attempt for the work of another runner.
  const own = ask(at);
  await Bun.sleep(300);
  await ok(s.end(id, at, { ok: false, error: ERROR, retry: { timestamp: Date.now() + 10, delay: 10 } }));
  const again = (await ok(s.start(id, (await s.latest(id)).snapshot.friendlyId))).snapshot.friendlyId;
  expect((await own).took).toBeGreaterThan(7_000);

  const cancelled = ask(again);
  await Bun.sleep(300);
  await ok(d.call("POST", `/api/v2/runs/${id}/cancel`, {}, d.secretKey));
  expect(await cancelled).toMatchObject({ states: ["PENDING_CANCEL"] });
  expect((await cancelled).took).toBeLessThan(2_000);
});
