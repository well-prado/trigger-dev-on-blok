// Deployments: a version of the code is built, indexed and made current, and which version a run gets.
import { expect, test } from "bun:test";
import { deployer } from "./deployer.ts";
import { account } from "./target.ts";
import type { Answer } from "./worker.ts";

const it = (name: string, body: () => Promise<void>, ms = 40_000) => test.concurrent(name, body, ms);
const refused = ({ status, body }: Answer) => ({ status, error: body.error });
const DIGEST = `sha256:${"a1".repeat(32)}`;
const HASH = "b095ca43d33cea88cff61b60ad2dffc1";
const NEW_ID = /^deployment_\w{20,}$/;

it("a deployment goes from its build to the current version", async () => {
  const d = await deployer();
  const git = { commitSha: "4eedc0e9339cd909d15328d30853be54479fbbf9", commitRef: "main", dirty: true };
  const made = await d.initialize({ contentHash: HASH, gitMeta: git, triggeredVia: "cli:manual" });
  expect(made.status).toBe(200);
  const { id, version, shortCode, imageTag } = made.body;
  expect(id).toMatch(NEW_ID);
  expect(shortCode).toMatch(/^\w{8}$/);
  expect(version).toMatch(/^\d{8}\.1$/);
  expect(imageTag).toEndWith(`/${d.projectRef}:${version}.production.${shortCode}`);
  expect(made.body).toEqual({
    id, version, shortCode, imageTag, contentHash: HASH, imagePlatform: "linux/amd64", supportsMachineImages: true, outcome: "created",
    externalBuildData: { buildId: "-", projectId: "-", buildToken: "-" }, canceledDeployments: [],
  });
  const { createdAt, ...building } = (await d.read(id)).body;
  expect(Date.now() - Date.parse(createdAt)).toBeLessThan(60_000);
  expect(building).toEqual({
    id, version, shortCode, status: "BUILDING", contentHash: HASH, imageReference: imageTag, imagePlatform: "linux/amd64", supportsMachineImages: true,
    commitSHA: git.commitSha, externalBuildData: { buildId: "-", projectId: "-", buildToken: "-" }, errorData: null, canceledReason: null,
  });
  expect((await d.call("GET", "/api/v1/deployments/current")).status).toBe(404);

  const indexed = await d.index(id, [{ id: "one" }, { id: "two" }]);
  expect(indexed.status).toBe(200);
  expect(indexed.body.id).toMatch(/^worker_/);
  expect(indexed.body).toMatchObject({ version, warnings: [] });
  const deploying = (await d.read(id)).body;
  expect(deploying.status).toBe("DEPLOYING");
  expect(deploying.worker).toMatchObject({ id: indexed.body.id, version });
  expect(deploying.worker.tasks.map(({ slug, filePath, exportName }: any) => ({ slug, filePath, exportName })).toSorted((x: any, y: any) => x.slug.localeCompare(y.slug))).toEqual([
    { slug: "one", filePath: "src/tasks.ts", exportName: "@deprecated" },
    { slug: "two", filePath: "src/tasks.ts", exportName: "@deprecated" },
  ]);
  // Indexed again, it answers with the same worker.
  expect((await d.index(id, [{ id: "one" }])).body.id).toBe(indexed.body.id);

  expect(await d.finalize(id, { imageDigest: DIGEST })).toEqual({ status: 200, events: [{ event: "complete", data: { id } }] });
  const deployed = (await d.read(id)).body;
  expect(deployed).toMatchObject({ status: "DEPLOYED", imageReference: `${imageTag}@${DIGEST}` });
  const current = (await d.call("GET", "/api/v1/deployments/current")).body;
  expect(current).toMatchObject({ id, version, shortCode, status: "DEPLOYED", git, runtime: "node-24", runtimeVersion: "v24.1.0" });
  expect(Date.parse(current.deployedAt)).toBeGreaterThanOrEqual(Date.parse(current.createdAt));
  // Once it is deployed, that is that.
  expect(await d.finalize(id)).toEqual({ status: 200, events: [{ event: "complete", data: { id } }] });
  expect(refused(await d.call("POST", `/api/v1/deployments/${id}/cancel`, {}))).toEqual({ status: 409, error: "Deployment is already in a final state and cannot be canceled" });
});

it("versions count up, and each deployment is listed newest first", async () => {
  const d = await deployer();
  const ids: string[] = [];
  for (let i = 1; i <= 7; i += 1) {
    const { body } = await d.initialize();
    expect(body.version).toEndWith(`.${i}`);
    ids.unshift(body.id);
  }
  const list = async (query: string) => (await d.call("GET", `/api/v1/deployments${query}`)).body;
  const all = await list("");
  expect(all.data.map(({ id }: any) => id)).toEqual(ids);
  expect(all.pagination).toEqual({});
  const { createdAt, shortCode, version, ...first } = all.data[0];
  expect(first).toEqual({ id: ids[0], runtime: "node-24", runtimeVersion: null, status: "BUILDING", deployedAt: null });
  // A page holds 5 at least.
  const page = await list("?page[size]=2");
  expect(page.data.map(({ id }: any) => id)).toEqual(ids.slice(0, 5));
  expect(page.pagination).toEqual({ next: ids[4] });
  expect((await list(`?page[size]=5&page[after]=${ids[4]}`)).data.map(({ id }: any) => id)).toEqual(ids.slice(5));

  await d.call("POST", `/api/v1/deployments/${ids[3]}/fail`, { error: { name: "BuildError", message: "no" } });
  expect((await list("?status=FAILED")).data).toMatchObject([{ id: ids[3], error: { name: "BuildError", message: "no" } }]);
  expect((await list("?period=1h")).data).toHaveLength(7);
  expect((await list(`?from=${new Date(Date.now() + 60_000).toISOString()}`)).data).toEqual([]);
  expect((await list(`?from=2020-01-01&to=2020-02-01`)).data).toEqual([]);
  expect((await d.call("GET", "/api/v1/deployments?status=LOST")).status).toBe(400);
  expect((await d.call("GET", "/api/v1/deployments?page[size]=101")).status).toBe(400);
});

it("two deployments made at the same time get different versions", async () => {
  const d = await deployer();
  const made = await Promise.all(Array.from({ length: 5 }, () => d.initialize()));
  expect(made.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200]);
  expect(new Set(made.map(({ body }) => body.version)).size).toBe(5);
});

it("a build that fails keeps its error and never goes on", async () => {
  const d = await deployer();
  const { id } = (await d.initialize()).body;
  const error = { name: "BuildError", message: "npm failed", stack: "at line 1", stderr: "oops" };
  expect(await d.call("POST", `/api/v1/deployments/${id}/fail`, { error })).toEqual({ status: 200, body: { id } });
  expect((await d.read(id)).body).toMatchObject({ status: "FAILED", errorData: error });
  // The first error stays.
  expect((await d.call("POST", `/api/v1/deployments/${id}/fail`, { error: { name: "Other", message: "later" } })).status).toBe(200);
  expect((await d.read(id)).body.errorData).toEqual(error);
  expect((await d.index(id, [{ id: "one" }])).status).toBe(500);
  const { events } = await d.finalize(id);
  expect(events).toEqual([{ event: "error", data: { error: "Worker deployment does not have a worker" } }]);
  expect((await d.call("POST", "/api/v1/deployments/deployment_unknown/fail", { error })).status).toBe(200);
  expect((await d.call("POST", `/api/v1/deployments/${id}/fail`, { error: { name: "x" } })).status).toBe(400);
});

it("a deployment is not finalized before it was indexed", async () => {
  const d = await deployer();
  const { id } = (await d.initialize()).body;
  expect((await d.finalize(id)).events).toEqual([{ event: "error", data: { error: "Worker deployment does not have a worker" } }]);
  expect((await d.read(id)).body).toMatchObject({ status: "BUILDING", errorData: null });
});

it("a login for the registry is only for a deployment that is being built", async () => {
  const d = await deployer();
  const login = (id: string) => d.call("POST", `/api/v1/deployments/${id}/generate-registry-credentials`, {});
  expect(refused(await login("deployment_unknown"))).toEqual({ status: 404, error: "Deployment not found" });
  const { id } = (await d.initialize()).body;
  const { status, body } = await login(id);
  // Only a registry that can make logins gives one: BLOK Cloud's here, and ECR at the original.
  if (process.env.SANDBOX_CLOUD) expect(body).toEqual({ username: expect.any(String), password: expect.any(String), expiresAt: expect.any(String), repositoryUri: expect.stringContaining(d.projectRef) });
  else expect({ status, error: body.error }).toEqual({ status: 409, error: "Registry not supported" });
  await d.call("POST", `/api/v1/deployments/${id}/cancel`, {});
  expect((await login(id)).status).toBe(409);
});

it("a deployment is canceled with a reason", async () => {
  const d = await deployer();
  const { id } = (await d.initialize()).body;
  expect(await d.call("POST", `/api/v1/deployments/${id}/cancel`, { reason: "changed my mind" })).toEqual({ status: 204, body: null });
  expect((await d.read(id)).body).toMatchObject({ status: "CANCELED", canceledReason: "changed my mind" });
  expect((await d.call("POST", `/api/v1/deployments/${id}/cancel`)).status).toBe(409);
  expect(refused(await d.call("POST", "/api/v1/deployments/deployment_unknown/cancel"))).toEqual({ status: 404, error: "Deployment not found" });
  expect(refused(await d.read("deployment_unknown"))).toEqual({ status: 404, error: "Deployment not found" });
});

it("a wrong schedule in the code fails the deployment", async () => {
  const d = await deployer();
  const { id } = (await d.initialize()).body;
  const { status, error } = refused(await d.index(id, [{ id: "bad", triggerSource: "schedule", schedule: { cron: "every day", timezone: "UTC" } }]));
  expect(status).toBeGreaterThanOrEqual(400);
  expect(status).toBeLessThan(500);
  const read = (await d.read(id)).body;
  expect(read.status).toBe("FAILED");
  expect(read.errorData.message).toBe(error);
});

it("a build queued elsewhere starts when it is told to", async () => {
  const d = await deployer();
  const { id } = (await d.initialize({ initialStatus: "PENDING" })).body;
  const status = async () => (await d.read(id)).body.status;
  const go = () => d.call("POST", `/api/v1/deployments/${id}/progress`, {});
  expect(await status()).toBe("PENDING");
  expect((await go()).status).toBe(204);
  expect(await status()).toBe("INSTALLING");
  expect((await go()).status).toBe(204);
  expect(await status()).toBe("BUILDING");
  expect(refused(await go())).toEqual({ status: 409, error: "Deployment is not in a progressable state (PENDING or INSTALLING)" });
});

it("an external id builds once, and --force builds it again", async () => {
  const d = await deployer();
  const externalId = "release-7";
  const first = (await d.initialize({ externalId })).body;
  expect(first.externalId).toBe(externalId);
  expect(refused(await d.initialize({ externalId }))).toEqual({
    status: 409, error: `A deployment for external id "${externalId}" is already in progress (version ${first.version}). Wait for it to finish, or deploy again with --force to cancel it and start a new one.`,
  });
  const second = (await d.initialize({ externalId, force: true })).body;
  expect(second.canceledDeployments).toEqual([{ version: first.version, shortCode: first.shortCode }]);
  expect((await d.read(first.id)).body).toMatchObject({ status: "CANCELED", canceledReason: `Superseded by a new deploy with --force for external id "${externalId}"` });
  await d.index(second.id, [{ id: "one" }]);
  await d.finalize(second.id, { skipPromotion: true });
  const again = (await d.initialize({ externalId })).body;
  expect(again).toMatchObject({ id: second.id, version: second.version, outcome: "existing", isPromoted: false });
  expect(again.externalBuildData).toBeUndefined();
  await d.promote(second.version);
  expect((await d.initialize({ externalId })).body).toMatchObject({ id: second.id, isPromoted: true });
  expect((await d.initialize({ force: true })).status).toBe(400);
});

it("promote goes forward, and back only when it is asked to", async () => {
  const d = await deployer();
  const [v1, v2, v3] = [await d.deploy([{ id: "t" }]), await d.deploy([{ id: "t" }]), await d.deploy([{ id: "t" }], { skipPromotion: true })];
  const current = async () => (await d.call("GET", "/api/v1/deployments/current")).body.version;
  expect(await current()).toBe(v2.version);
  expect(await d.promote(v3.version)).toEqual({ status: 200, body: { id: v3.id, version: v3.version, shortCode: v3.shortCode } });
  expect(await current()).toBe(v3.version);
  expect(refused(await d.promote(v3.version))).toEqual({ status: 400, error: "Deployment is already the current deployment." });
  expect(refused(await d.promote(v1.version))).toEqual({ status: 400, error: "Cannot promote a deployment that is older than the current deployment." });
  expect((await d.promote(v1.version, "?allowRollbacks=true")).status).toBe(200);
  expect(await current()).toBe(v1.version);
  // `trigger promote` sends the person's own token and names the environment beside it.
  const asPerson = async (headers: Record<string, string>) => {
    const res = await fetch(new URL(`/api/v1/deployments/${v3.version}/promote`, account().url), { method: "POST", headers: { authorization: `Bearer ${d.pat}`, ...headers } });
    return { status: res.status, body: (await res.json()) as any };
  };
  expect(refused(await asPerson({}))).toEqual({ status: 400, error: "Specify a project ref and environment" });
  expect(await asPerson({ "x-trigger-project-ref": d.projectRef, "x-trigger-environment": "prod" })).toMatchObject({ status: 200, body: { version: v3.version } });
  expect(refused(await d.promote("20200101.1"))).toEqual({ status: 404, error: "Deployment not found" });
  const building = (await d.initialize()).body;
  expect(refused(await d.promote(building.version))).toEqual({ status: 400, error: "Deployment is not associated with a worker and cannot be promoted." });
  await d.index(building.id, [{ id: "t" }]);
  expect(refused(await d.promote(building.version))).toEqual({ status: 400, error: "Deployment must be in the DEPLOYED state to be promoted." });
});

const THRESHOLD = "/api/v1/deployments/skew-protection-threshold";
const BAD_THRESHOLD = 'Expected a JSON body like { "version": "20261108.5" }, or { "version": "20261108.5", "task": "my-task" } for one task';

it("a skew protection threshold is set for the environment and for a task, and cleared", async () => {
  const d = await deployer();
  const [old, now] = [await d.deploy([{ id: "t" }, { id: "gone" }]), await d.deploy([{ id: "t" }])];
  const later = await d.deploy([{ id: "t" }], { skipPromotion: true });
  const threshold = (made: { id: string; version: string }) => ({ version: made.version, setAt: expect.any(String), setBy: { type: "api" }, deploymentId: made.id });
  const set = (body?: object, as?: string) => d.call("PUT", THRESHOLD, body, as);
  const none = { currentVersion: now.version, threshold: null, tasks: {} };
  expect(await d.call("GET", THRESHOLD)).toEqual({ status: 200, body: none });
  const first = await set({ version: now.version });
  expect(first).toEqual({ status: 200, body: { ...none, threshold: threshold(now) } });
  // Set again to the same version, it is still the first one.
  expect(await set({ version: now.version }, d.secretKey)).toEqual(first);
  const both = { currentVersion: now.version, threshold: threshold(now), tasks: { t: threshold(old) } };
  expect(await set({ version: old.version, task: "t" })).toEqual({ status: 200, body: both });
  expect(await d.call("GET", THRESHOLD, undefined, d.secretKey)).toEqual({ status: 200, body: both });

  for (const body of [undefined, {}, { version: 5 }, { version: "1".repeat(65) }, { version: now.version, task: "" }]) expect(refused(await set(body))).toEqual({ status: 400, error: BAD_THRESHOLD });
  expect(refused(await set({ version: "v2" }))).toEqual({ status: 400, error: '"v2" isn\'t a deployment version. Versions look like 20261108.5.' });
  expect(refused(await set({ version: "9.9" }))).toEqual({ status: 404, error: "No deployed deployment with version 9.9 in this environment." });
  expect(refused(await set({ version: old.version, task: "gone" }))).toEqual({ status: 404, error: `No task "gone" in the current deployment (${now.version}).` });
  expect(refused(await set({ version: later.version }))).toEqual({
    status: 409, error: `The current deployment (${now.version}) is below ${later.version}. Promote it first: sessions move to the current deployment, so a threshold can't be above it.`,
  });
  expect(refused(await d.call("GET", THRESHOLD, undefined, d.pat)).status).toBe(401);
  const { token } = (await d.call("POST", "/api/v1/auth/public-tokens", { scopes: ["read:deployments"] }, d.secretKey)).body;
  expect((await d.call("GET", THRESHOLD, undefined, token ?? "none")).status).toBe(401);

  expect(refused(await d.call("DELETE", `${THRESHOLD}?task=`))).toEqual({ status: 400, error: '"task" is a task id of 1 to 256 characters.' });
  expect(await d.call("DELETE", `${THRESHOLD}?task=unknown`)).toEqual({ status: 200, body: both });
  expect(await d.call("DELETE", `${THRESHOLD}?task=t`)).toEqual({ status: 200, body: { ...both, tasks: {} } });
  expect(await d.call("DELETE", THRESHOLD)).toEqual({ status: 200, body: none });
  expect(await d.call("DELETE", THRESHOLD)).toEqual({ status: 200, body: none });
});

it("going back to a version clears the thresholds above it, and says so", async () => {
  const d = await deployer();
  const tasks = [{ id: "a" }, { id: "b" }];
  const first = await d.deploy(tasks);
  // Ten versions, so the numbers and not the letters decide: .10 is above .9.
  const made = [first];
  for (let i = 0; i < 9; i++) made.push(await d.deploy(tasks));
  const [ninth, tenth] = made.slice(-2) as [typeof first, typeof first];
  for (const body of [{ version: tenth.version }, { version: ninth.version, task: "a" }, { version: tenth.version, task: "b" }]) expect((await d.call("PUT", THRESHOLD, body)).status).toBe(200);
  expect(await d.promote(ninth.version, "?allowRollbacks=true")).toEqual({
    status: 200,
    body: { id: ninth.id, version: ninth.version, shortCode: ninth.shortCode, skewProtectionThresholdCleared: { threshold: { version: tenth.version }, tasks: { b: { version: tenth.version } } } },
  });
  expect((await d.call("GET", THRESHOLD)).body).toMatchObject({ currentVersion: ninth.version, threshold: null, tasks: { a: { version: ninth.version } } });
  // Going forward clears nothing.
  expect((await d.promote(tenth.version)).body).toEqual({ id: tenth.id, version: tenth.version, shortCode: tenth.shortCode });
});

it("a threshold needs a current version, and never applies in development", async () => {
  const d = await deployer();
  expect((await d.call("GET", THRESHOLD)).body).toEqual({ currentVersion: null, threshold: null, tasks: {} });
  const made = await d.deploy([{ id: "t" }], { skipPromotion: true });
  expect(refused(await d.call("PUT", THRESHOLD, { version: made.version }))).toEqual({ status: 409, error: `This environment has no current deployment. Promote ${made.version} first.` });
  const { apiKey } = (await d.call("GET", `/api/v1/projects/${d.projectRef}/dev`, undefined, d.pat)).body;
  const development = { status: 400, error: "Skew protection thresholds don't apply to development environments." };
  expect(refused(await d.call("PUT", THRESHOLD, { version: "v2" }, apiKey))).toEqual(development);
  expect(refused(await d.call("DELETE", THRESHOLD, undefined, apiKey))).toEqual(development);
});

it("a run waits for the first version that has its task", async () => {
  const d = await deployer();
  const run = await d.trigger("later");
  await d.until(() => d.taken(run), ({ status }) => status === "PENDING_VERSION");
  await d.deploy([{ id: "other" }]);
  expect((await d.run(run)).status).toBe("PENDING_VERSION");
  await d.deploy([{ id: "later" }]);
  // Nothing here takes runs for this image; it is enough that it left the wait.
  await d.until(() => d.run(run), ({ status }) => status !== "PENDING_VERSION");
});

it("the schedules in the code follow the version made current", async () => {
  const d = await deployer();
  const at = (cron: string) => [{ id: "clock", triggerSource: "schedule", schedule: { cron, timezone: "UTC" } }];
  const first = await d.deploy(at("0 5 * * *"));
  const crons = async () => (await d.call("GET", "/api/v1/schedules", undefined, d.secretKey)).body.data.map(({ generator }: any) => generator.expression);
  expect(await crons()).toEqual(["0 5 * * *"]);
  await d.deploy(at("0 6 * * *"));
  expect(await crons()).toEqual(["0 6 * * *"]);
  await d.promote(first.version, "?allowRollbacks=true");
  expect(await crons()).toEqual(["0 5 * * *"]);
});

it("the CLI works with a key of its own, and reads what a build may know", async () => {
  const d = await deployer();
  expect(d.key).toMatch(/^tr_prod_sk_\w{24}$/);
  expect(d.key).not.toBe(d.secretKey);
  expect(await d.call("GET", `/api/v1/projects/${d.projectRef}/prod/deploy-settings`)).toEqual({ status: 200, body: { build_path: "depot" } });
  expect(refused(await d.call("GET", `/api/v1/projects/${d.projectRef}/staging/deploy-settings`))).toEqual({ status: 403, error: "API key does not belong to this project environment" });
  await d.call("POST", `/api/v1/projects/${d.projectRef}/envvars/prod/import`, { variables: { FOR_BOTH: "yes" }, override: true }, d.pat);
  const { variables, ...rest } = (await d.call("GET", `/api/v1/projects/${d.projectRef}/build-envvars`)).body;
  expect(rest).toEqual({ allowEmptyEnvironmentVariableValues: false });
  // The key it gives is the caller's, never the environment's own.
  expect(variables).toMatchObject({ FOR_BOTH: "yes", TRIGGER_SECRET_KEY: d.key });
  expect((await d.call("GET", `/api/v1/projects/${d.projectRef}/envvars`)).body.variables.TRIGGER_SECRET_KEY).toBe(d.key);
  const dev = (await d.call("GET", `/api/v1/projects/${d.projectRef}/dev`, undefined, d.pat)).body.apiKey;
  expect((await d.call("GET", `/api/v1/projects/${d.projectRef}/build-envvars`, undefined, dev)).status).toBe(400);
  expect((await d.call("POST", `/api/v1/projects/${d.projectRef}/dev/deploy-key`, undefined, d.pat)).status).toBe(400);
});
