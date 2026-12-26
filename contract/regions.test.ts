// Groups of supervisors, as whoever runs the server makes them: each takes the runs of its own region, its token is replaced
// with no stop, and a container acts only for its own environment. The official supervisor must be stopped.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { deployer } from "./deployer.ts";
import { person } from "./person.ts";
import { ok, platform, supervisor } from "./supervisor.ts";
import { TARGET } from "./target.ts";
import { call } from "./worker.ts";

setDefaultTimeout(120_000);
const id = crypto.randomUUID().slice(0, 8);
const [admin, stranger] = await Promise.all([person(`operator-${id}@example.com`), person(`stranger-${id}@example.com`)]);
await TARGET.makeAdmin(`operator-${id}@example.com`);
const ask = (method: string, path: string, body?: unknown, as: string = admin) => call(method, `/admin/api/v1/workers${path}`, as, body);
const group = async (name: string, more: object = {}) => {
  const { token, workerGroup } = await ok(ask("POST", "", { name, ...more }));
  return { id: workerGroup.id as string, name, token: token.plaintext as string, tokens: (body?: unknown) => ask("POST", `/${workerGroup.id}/token`, body) };
};
const dequeue = (as: string) => platform("POST", "/dequeue", {}, as);
/** The runs a group is given: at least as many as wanted, and the ones that come with the next ask. */
async function taken(as: string, wanted = 1) {
  const all: any[] = [];
  await d.until(async () => all.push(...(await ok(dequeue(as)))), () => all.length >= wanted, 45_000);
  // The official server holds an ask for some seconds when it has nothing to give.
  return [...all, ...(await ok(dequeue(as)))];
}

let far: Awaited<ReturnType<typeof group>>;
let d: Awaited<ReturnType<typeof deployer>>;
const trigger = (options: object, key = d.secretKey) => call("POST", "/api/v1/tasks/t/trigger", key, { payload: {}, options });
const regionOf = async (run: string) => (await d.run(run)).region as string;
beforeAll(async () => {
  far = await group(`far-${id}`, { description: "Far away" });
  d = await deployer();
  await d.deploy([{ id: "t" }]);
});
afterAll(() => supervisor.takeAll());

test("only who runs the server makes groups, and a name is used once", async () => {
  expect(await ask("GET", "", undefined, stranger)).toEqual({ status: 403, body: { error: "You must be an admin to perform this action" } });
  expect((await ask("POST", "", { name: "theirs" }, stranger)).status).toBe(403);
  expect((await ask("POST", `/${far.id}/token`, { action: "rotate" }, stranger)).status).toBe(403);
  expect(await ask("GET", "", undefined, "tr_pat_unknown")).toEqual({ status: 401, body: { error: "Invalid or Missing API key" } });
  expect((await ask("GET", "")).body.workerGroups).toContainEqual(expect.objectContaining({ id: far.id, name: far.name, masterQueue: far.name, description: "Far away", type: "MANAGED", hidden: false }));
  expect(await ask("POST", "", { name: far.name })).toEqual({ status: 400, body: { error: "worker group already exists", workerGroup: expect.objectContaining({ id: far.id }) } });
  expect((await ask("POST", "", { name: `x-${id}`, region: "with space" })).status).toBe(400);
});

test("a run goes to the region it asks for, and only its group takes it", async () => {
  expect(await trigger({ region: "nowhere" })).toMatchObject({ status: 422, body: { error: 'The region you specified doesn\'t exist ("nowhere").' } });
  const [asked, usual, empty] = await Promise.all([trigger({ region: far.name }), trigger({}), trigger({ region: "" })].map((run) => ok(run)));
  const home = await regionOf(usual.id);
  expect(home).not.toBe(far.name);
  expect([await regionOf(asked.id), await regionOf(empty.id)]).toEqual([far.name, home]);
  const { data } = await d.until(() => ok(call("GET", `/api/v1/runs?filter[region]=${far.name}`, d.secretKey)), (page) => page.data.length > 0);
  expect(data.map((run: any) => [run.id, run.region])).toEqual([[asked.id, far.name]]);
  expect((await taken(far.token)).map((message) => message.run.friendlyId)).toEqual([asked.id]);
  await supervisor.take(usual.id);
  await supervisor.take(empty.id);
  expect(supervisor.took(asked.id)).toBe(false);
});

test("an item of a batch with an unknown region fails alone", async () => {
  const batch = await ok(call("POST", "/api/v3/batches", d.secretKey, { runCount: 2 }));
  const lines = [{ index: 0, task: "t", payload: "1", options: { region: "nowhere" } }, { index: 1, task: "t", payload: "1", options: { region: far.name } }];
  const res = await fetch(new URL(`/api/v3/batches/${batch.id}/items`, TARGET.url), {
    method: "POST", headers: { authorization: `Bearer ${d.secretKey}`, "content-type": "application/x-ndjson" }, body: lines.map((line) => JSON.stringify(line)).join("\n") + "\n",
  });
  expect(res.status).toBe(200);
  const [message] = await taken(far.token);
  expect(await regionOf(message.run.friendlyId)).toBe(far.name);
});

test("a project has a region of its own, which its members choose", async () => {
  const choose = (region: unknown, as: string = d.pat) => call("PUT", `/api/v1/projects/${d.projectRef}/default-region`, as, { region });
  const before = await ok(trigger({}));
  const home = await regionOf(before.id);
  const unknown = await choose("nowhere");
  expect(unknown).toMatchObject({ status: 400, body: { error: "Region 'nowhere' not found" } });
  expect(unknown.body.availableRegions).toEqual(expect.arrayContaining([home, far.name]));
  expect((await choose("")).status).toBe(400);
  expect(await choose(far.name, stranger)).toEqual({ status: 404, body: { error: "Project not found" } });
  expect((await choose(far.name, d.secretKey)).status).toBe(401);
  expect(await choose(far.name)).toEqual({ status: 200, body: { id: far.id, name: far.name } });
  const after = await ok(trigger({}));
  expect(await regionOf(after.id)).toBe(far.name);
  // Run again, a run goes where it went.
  const again = await ok(call("POST", `/api/v1/runs/${before.id}/replay`, d.secretKey, {}));
  expect(await regionOf(again.id)).toBe(home);
  expect((await choose(home)).status).toBe(200);
  // A run that was taken and never started comes back after a minute, so others may be here too.
  const runs = (await taken(far.token)).map((message) => message.run.friendlyId);
  expect(runs).toContain(after.id);
  expect(runs).not.toContain(before.id);
  expect(runs).not.toContain(again.id);
});

test("a hidden region is for nobody", async () => {
  const hidden = await group(`hidden-${id}`, { hidden: true });
  expect(await trigger({ region: hidden.name })).toMatchObject({ status: 422, body: { error: `The region you specified isn't available to you ("${hidden.name}").` } });
  expect((await call("PUT", `/api/v1/projects/${d.projectRef}/default-region`, d.pat, { region: hidden.name })).status).toBe(400);
});

test("the token of a group is replaced with no stop", async () => {
  const g = await group(`turning-${id}`);
  // Under a new name each time: the official server remembers a supervisor it let in for ten minutes.
  const opens = async (token: string) => (await platform("POST", "/connect", { metadata: {} }, token, { "x-trigger-worker-instance-name": crypto.randomUUID() })).status;
  const replaced = await ok(g.tokens({ action: "rotate" }));
  expect(replaced).toEqual({ outcome: "rotated worker group token", token: expect.stringMatching(/^tr_wgt_\w{40}$/), previousTokenValidUntil: expect.any(String) });
  expect(Math.round((Date.parse(replaced.previousTokenValidUntil) - Date.now()) / 3_600_000)).toBe(48);
  expect([await opens(g.token), await opens(replaced.token)]).toEqual([200, 200]);
  // Only one may be on its way out, or a supervisor that never heard of the newest would be shut out.
  expect(await g.tokens({ action: "rotate" })).toEqual({
    status: 409, body: { error: "previous worker group token is still within its grace period; revoke it first", previousTokenValidUntil: replaced.previousTokenValidUntil },
  });
  expect(await g.tokens({ action: "revoke-previous" })).toEqual({ status: 200, body: { outcome: "revoked previous worker group token" } });
  const brief = await ok(g.tokens({ action: "rotate", graceSeconds: 1 }));
  await Bun.sleep(1_500);
  expect([await opens(replaced.token), await opens(brief.token)]).toEqual([401, 200]);
  for (const body of [{}, { action: "burn" }, { action: "rotate", graceSeconds: 0 }, { action: "delete-child" }]) expect(await g.tokens(body)).toMatchObject({ status: 400, body: { error: "invalid request body" } });
  for (const action of ["rotate", "revoke-previous", "mint-child"]) expect(await ask("POST", "/nobody/token", { action })).toEqual({ status: 404, body: { error: "worker group not found" } });
});

test("a child token speaks for runs and takes none", async () => {
  const child = await ok(far.tokens({ action: "mint-child" }));
  expect(child).toEqual({ outcome: "minted child worker group token", tokenId: expect.any(String), token: expect.stringMatching(/^tr_wgt_\w{40}$/) });
  expect(await dequeue(child.token)).toMatchObject({ status: 403, body: { error: "Child worker tokens cannot dequeue" } });
  const { id: run } = await ok(trigger({ region: far.name }));
  await taken(far.token);
  expect((await platform("GET", `/runs/${run}/snapshots/latest`, undefined, child.token)).status).toBe(200);
  expect(await far.tokens({ action: "delete-child", tokenId: child.tokenId })).toEqual({ status: 200, body: { outcome: "deleted child worker group token" } });
  expect(await far.tokens({ action: "delete-child", tokenId: child.tokenId })).toEqual({ status: 404, body: { error: "child token not found for this worker group" } });
});

test("a container of one environment moves no run of another", async () => {
  const other = await deployer();
  await other.deploy([{ id: "t" }]);
  const theirs = await ok(call("POST", "/api/v1/tasks/t/trigger", other.secretKey, { payload: {}, options: { region: far.name } }));
  const mine = await ok(trigger({ region: far.name }));
  const messages = await taken(far.token, 2);
  const [message, own] = [theirs.id, mine.id].map((run) => messages.find((one) => one.run.friendlyId === run));
  const run = `/runs/${theirs.id}`;
  const snapshot = `${run}/snapshots/${message.snapshot.friendlyId}`;
  const as = (environment: string, method: string, path: string, body?: unknown) => platform(method, path, body, far.token, { "x-trigger-worker-environment-id": environment });
  const start = { supportsRunTokenRefresh: true, supportsUsageJwtRefresh: true, supportsRootKeyFreeExecution: true };
  const end = { completion: { id: theirs.id, ok: true, output: "1", outputType: "application/json" } };
  for (const [method, path, body] of [
    ["GET", `${run}/snapshots/latest`], ["GET", `${run}/snapshots/since/${message.snapshot.friendlyId}`], ["GET", `${snapshot}/continue`], ["POST", `${snapshot}/attempts/start`, start],
    ["POST", `${snapshot}/attempts/complete`, end], ["POST", `${snapshot}/release`, { reason: "theirs" }], ["POST", `${snapshot}/restore-outcome`, { outcome: "fail", reason: "theirs" }],
  ] as [string, string, unknown?][]) expect((await as(own.environment.id, method, path, body)).status, path).toBeGreaterThanOrEqual(400);
  const { execution } = await ok(as(message.environment.id, "GET", `${run}/snapshots/latest`));
  expect(execution.snapshot).toMatchObject({ friendlyId: message.snapshot.friendlyId, executionStatus: "PENDING_EXECUTING" });
  // Said to be nobody's, as a supervisor that does not check its containers sends it, the call is the supervisor's own.
  expect((await as("", "GET", `${run}/snapshots/latest`)).status).toBe(200);
  expect((await as(message.environment.id, "POST", `${snapshot}/attempts/start`, start)).status).toBe(200);
});
