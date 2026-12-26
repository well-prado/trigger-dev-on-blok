// Runs and sessions held to the deployment that has the caller's own name for it (`externalDeploymentId`), and runs that wait for one.
import { expect, test } from "bun:test";
import { deployer } from "./deployer.ts";
import { call, must, startWorker } from "./worker.ts";

const it = (name: string, body: () => Promise<void>) => test.concurrent(name, body, 60_000);
const T = [{ id: "t" }];
const agent = (id: string) => ({ id, triggerSource: "agent", agentConfig: { type: "ai-sdk-chat", versionSkew: "follow-mid-turn", turnHandover: true } });
type Deployer = Awaited<ReturnType<typeof deployer>>;

const land = (d: Deployer, externalId: string, tasks: Parameters<Deployer["deploy"]>[0] = T, more: object = {}) => d.deploy(tasks, more, { externalId });
const begun = async (d: Deployer, id: string) => (await d.until(() => d.taken(id), ({ version }) => !!version)).version as string;

it("a run goes to the newest deployment of the id it names, unless it is held to a version", async () => {
  const d = await deployer();
  const first = await land(d, "one");
  const again = await must(d.initialize({ externalId: "one", force: true }));
  await must(d.index(again.id, T));
  await d.finalize(again.id, {});
  const other = await d.deploy(T);
  const began = async (options: object) => begun(d, await d.trigger("t", options));
  expect(await began({ externalDeploymentId: " one " })).toBe(again.version);
  expect(await began({ externalDeploymentId: "one", lockToVersion: first.version })).toBe(first.version);
  expect(await began({ externalDeploymentId: null })).toBe(other.version);
  expect(await began({ externalDeploymentId: "  " })).toBe(other.version);
  const replayed = await must(call("POST", `/api/v1/runs/${await d.trigger("t", { externalDeploymentId: "one" })}/replay`, d.secretKey));
  expect(await begun(d, replayed.id)).toBe(other.version);
});

it("a run waits for a deployment of its id, through any other", async () => {
  const d = await deployer();
  await d.deploy(T);
  const id = await d.trigger("t", { externalDeploymentId: "late" });
  const delayed = await d.trigger("t", { externalDeploymentId: "late", delay: "1h" });
  const batch = await must(call("POST", "/api/v2/tasks/batch", d.secretKey, { items: [{ task: "t", payload: {}, options: { externalDeploymentId: "late" } }] }));
  const [batched] = (await d.until(() => must(call("GET", `/api/v1/batches/${batch.id}`, d.secretKey)), ({ runs }) => runs.length === 1)).runs;
  const never = await d.trigger("t", { externalDeploymentId: "never" });
  const all = [id, delayed, batched, never] as string[];
  const states = async () => Promise.all(all.map(async (one) => (await d.run(one)).status));
  expect(await d.until(states, (now) => now.every((status) => status === "PENDING_VERSION"))).toHaveLength(4);
  await land(d, "another");
  await Bun.sleep(1500);
  expect(await states()).toEqual(Array(4).fill("PENDING_VERSION"));
  // Not even promoted: it is the one they asked for.
  const mine = await land(d, "late", T, { skipPromotion: true });
  expect(await begun(d, all[0]!)).toBe(mine.version);
  expect(await begun(d, all[2]!)).toBe(mine.version);
  await d.until(states, (now) => now[1] === "DELAYED");
  expect((await states())[3]).toBe("PENDING_VERSION");
  // Brought forward, the delayed one starts in the version it waited for.
  await must(call("POST", `/api/v1/runs/${delayed}/reschedule`, d.secretKey, { delay: "1s" }));
  expect(await begun(d, delayed)).toBe(mine.version);
  // One can be canceled while it waits.
  await must(call("POST", `/api/v2/runs/${never}/cancel`, d.secretKey));
  expect(await d.until(() => d.run(never), ({ status }) => status === "CANCELED")).toMatchObject({ status: "CANCELED" });
});

it("a run whose deployment does not come in its time to live expires", async () => {
  const d = await deployer();
  const id = await d.trigger("t", { externalDeploymentId: "never", ttl: "2s" });
  const { status, error } = await d.until(() => d.run(id), ({ status }) => status === "EXPIRED");
  expect({ status, error }).toEqual({ status: "EXPIRED", error: { message: "Run expired because no deployment with external id 'never' became available" } } as never);
});

it("in development the id says nothing, and one too long is refused", async () => {
  const w = await startWorker(T);
  await w.take(await w.trigger("t", { externalDeploymentId: "never" }));
  const long = await w.call("POST", "/api/v1/tasks/t/trigger", { payload: {}, options: { externalDeploymentId: "x".repeat(129) } });
  expect(long.status).toBe(400);
});

it("a session is held to the deployment it names until it moves", async () => {
  const d = await deployer();
  const tasks = [agent("chat")];
  const session = async (name: string, more: object) => must(d.call("POST", "/api/v1/sessions", { type: "chat.agent", externalId: name, taskIdentifier: "chat", triggerConfig: { basePayload: {}, ...more } }, d.secretKey));
  const config = async (name: string) => (await must(d.call("GET", `/api/v1/sessions/${name}`, undefined, d.secretKey))).triggerConfig;
  const move = (name: string, callingRunId: string, more: object) => must(d.call("POST", `/api/v1/sessions/${name}/end-and-continue`, { callingRunId, reason: "upgrade", ...more }, d.secretKey));
  const one = await land(d, "one", tasks);
  const two = await land(d, "two", tasks);
  const three = await d.deploy(tasks);

  const a = await session("a", { externalDeploymentId: " one " });
  expect(a).toMatchObject({ pendingVersion: false });
  expect(await config("a")).toMatchObject({ externalDeploymentId: "one" });
  expect(await begun(d, a.runId)).toBe(one.version);
  // Any other move keeps it, one for an upgrade names the next or none.
  const kept = await move("a", a.runId, { reason: "manual", externalDeploymentId: "two" });
  expect(await begun(d, kept.runId)).toBe(one.version);
  const moved = await move("a", kept.runId, { externalDeploymentId: "two" });
  expect(await config("a")).toMatchObject({ externalDeploymentId: "two" });
  expect(await begun(d, moved.runId)).toBe(two.version);
  const free = await move("a", moved.runId, {});
  expect((await config("a")).externalDeploymentId).toBeUndefined();
  expect(await begun(d, free.runId)).toBe(three.version);
  const waiting = await move("a", free.runId, { externalDeploymentId: "later" });
  expect(waiting).toMatchObject({ swapped: true, pendingVersion: true });
  // A reply half done never waits for a deployment: it goes on where it began.
  const b = await session("b", { externalDeploymentId: "one" });
  await begun(d, b.runId);
  const half = await move("b", b.runId, { externalDeploymentId: "later", handover: { afterSteps: 1 } });
  expect(await begun(d, half.runId)).toBe(one.version);
  const half2 = await move("b", half.runId, { externalDeploymentId: "two", handover: { afterSteps: 1 } });
  expect(await begun(d, half2.runId)).toBe(two.version);

  // A threshold above it, or a deployment that is not there, and the id no longer counts.
  const c = await session("c", { externalDeploymentId: "never" });
  expect(c).toMatchObject({ pendingVersion: true });
  await must(d.call("PUT", "/api/v1/deployments/skew-protection-threshold", { version: two.version }, d.secretKey));
  expect((await config("c")).externalDeploymentId).toBeUndefined();
  expect((await config("b")).externalDeploymentId).toBe("two");
  const e = await session("e", { externalDeploymentId: "one" });
  expect((await config("e")).externalDeploymentId).toBeUndefined();
  expect(await begun(d, e.runId)).toBe(three.version);
});
