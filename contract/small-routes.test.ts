// Routes that the CLI, its MCP server and older SDKs call around a project: tokens, versions, what is on, what is paused.
import { expect, test } from "bun:test";
import { TARGET, account } from "./target.ts";
import { call, must, startWorker, until } from "./worker.ts";

const a = account();
type Worker = Awaited<ReturnType<typeof startWorker>>;
/** A status and what was said, without what differs from server to server. */
const said = async (answer: ReturnType<typeof call>) => {
  const { status, body } = await answer;
  if (body?.issues) delete body.issues;
  return [status, body];
};
const claimsOf = (token: string) => JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString());

test("a key that was reset makes a new run", async () => {
  const w = await startWorker([{ id: "one" }]);
  const first = await w.trigger("one", { idempotencyKey: "same" });
  expect(await w.trigger("one", { idempotencyKey: "same" })).toBe(first);
  const reset = (key: string, body?: object) => call("POST", `/api/v1/idempotencyKeys/${key}/reset`, w.key, body);
  expect(await said(reset("same", { taskIdentifier: "one" }))).toEqual([200, { id: "same" }]);
  expect(await w.trigger("one", { idempotencyKey: "same" })).not.toBe(first);
  expect((await w.read(first)).idempotencyKey).toBeUndefined();
  expect({ other: await said(reset("same", { taskIdentifier: "two" })), unknown: await said(reset("no", { taskIdentifier: "one" })) }).toMatchSnapshot();
  expect([(await reset("same", {})).status, (await reset("same", { taskIdentifier: "" })).status]).toEqual([400, 400]);
}, 30_000);

test("a key and a person each get a token for an environment", async () => {
  const w = await startWorker([{ id: "one" }]);
  const run = await w.trigger("one");
  const ofKey = await must(call("POST", "/api/v1/auth/jwt", w.key, { claims: { scopes: ["read:runs"] }, expirationTime: "1h" }));
  expect(Object.keys(ofKey)).toEqual(["token"]);
  const { exp, iat, scopes, pub, act } = claimsOf(ofKey.token);
  expect([exp - iat, scopes, pub, act]).toEqual([3600, ["read:runs"], true, undefined]);
  expect((await call("GET", `/api/v3/runs/${run}`, ofKey.token)).status).toBe(200);

  const path = `/api/v1/projects/${w.projectRef}/dev/jwt`;
  const ofPerson = await must(call("POST", path, a.pat, { claims: { scopes: ["read:query", "write:query", "read:runs"] } }));
  expect(Object.keys(ofPerson).sort()).toEqual(["environmentId", "token"]);
  const claims = claimsOf(ofPerson.token);
  expect([claims.exp - claims.iat, claims.act.client]).toEqual([3600, "personal-access-token"]);
  expect((await call("GET", `/api/v3/runs/${run}`, ofPerson.token)).status).toBe(200);
  // What a browser's token may not do, a person's may.
  const dashboard = await must(call("POST", "/api/v1/query/dashboards", ofPerson.token, { title: "Mine" }));
  await must(call("DELETE", `/api/v1/query/dashboards/${dashboard.id}`, ofPerson.token));
  expect({
    byKey: await said(call("POST", path, w.key, {})),
    noProject: await said(call("POST", "/api/v1/projects/proj_nothing/dev/jwt", a.pat, {})),
    noStage: await said(call("POST", `/api/v1/projects/${w.projectRef}/nowhere/jwt`, a.pat, {})),
    past: await said(call("POST", path, a.pat, { expirationTime: "-5m" })),
    long: await said(call("POST", "/api/v1/auth/jwt", w.key, { expirationTime: "60d" })),
    wrong: await said(call("POST", "/api/v1/auth/jwt", w.key, { claims: { scopes: "all" } })),
    byToken: await said(call("POST", "/api/v1/auth/jwt", ofKey.token, {})),
  }).toMatchSnapshot();
}, 30_000);

test("the version of the code that runs in an environment, with its tasks", async () => {
  const schema = { type: "object", properties: { to: { type: "string" } }, required: ["to"] };
  const w = await startWorker([{ id: "plain" }, { id: "email", queue: { name: "mail", concurrencyLimit: 2 }, payloadSchema: schema, description: "Sends one" } as never]);
  const path = `/api/v1/projects/${w.projectRef}/dev/workers/current`;
  const shown = (body: any) => ({ ...body, worker: { ...body.worker, id: "worker", version: "version", tasks: body.worker.tasks.map((task: object) => ({ ...task, id: "task", createdAt: "time" })) }, urls: { runs: body.urls.runs.replace(/^.*\/orgs\/.*\/projects\/[^/]*/, "").replace(w.version, "version") } });
  const body = await must(call("GET", path, a.pat));
  expect([body.worker.version, body.worker.id.startsWith("worker_"), body.worker.tasks[0].id.startsWith("task_")]).toEqual([w.version, true, true]);
  expect(shown(body)).toMatchSnapshot();
  expect({ byKey: await said(call("GET", path, w.key)), none: await said(call("GET", `/api/v1/projects/${w.projectRef}/prod/workers/current`, a.pat)), noProject: await said(call("GET", "/api/v1/projects/proj_nothing/dev/workers/current", a.pat)) }).toMatchSnapshot("no version");
}, 30_000);

test("whether `trigger dev` is on, and the first time a project was used", async () => {
  const w = await startWorker([{ id: "one" }]);
  const status = `/api/v1/projects/${w.projectRef}/dev-status`;
  const connected = w.connect(4_000);
  await until(() => must(call("GET", status, a.pat)), (body) => body.isConnected === true);
  await connected;
  expect({ byKey: await said(call("GET", status, w.key)), noProject: await said(call("GET", "/api/v1/projects/proj_nothing/dev-status", a.pat)) }).toMatchSnapshot("status");

  const init = `/api/v1/projects/${w.projectRef}/init`;
  const first = await must(call("POST", init, a.pat));
  expect([typeof first.id, Date.parse(first.initializedAt) > 0]).toEqual(["string", true]);
  expect(await must(call("POST", init, a.pat))).toEqual(first);
  expect((await call("POST", "/api/v1/projects/proj_nothing/init", a.pat)).status).toBe(404);
  const runtimes = await must(call("GET", "/api/v1/projects/runtimes", a.pat));
  expect(Array.isArray(runtimes) ? "list" : Object.keys(runtimes)).toMatchSnapshot("runtimes");
}, 60_000);

test("a paused environment starts no runs until it goes on", async () => {
  const w = await startWorker([{ id: "one" }]);
  const path = `/api/v1/projects/${w.projectRef}/dev`;
  expect(await said(call("POST", `${path}/pause`, a.pat))).toMatchSnapshot("paused");
  const run = await w.trigger("one");
  await expect(w.take(run, 3_000)).rejects.toThrow("not handed out");
  expect(await said(call("POST", `${path}/resume`, a.pat))).toMatchSnapshot("resumed");
  await w.take(run, 70_000);
  expect({ byKey: await said(call("POST", `${path}/pause`, w.key)), noProject: await said(call("POST", "/api/v1/projects/proj_nothing/dev/pause", a.pat)), noStage: await said(call("POST", `/api/v1/projects/${w.projectRef}/x/pause`, a.pat)) }).toMatchSnapshot("refused");
}, 90_000);

test("where a run is, and whose a key is", async () => {
  const w = await startWorker([{ id: "one" }]);
  const run = await w.trigger("one");
  expect(await said(call("GET", `/api/v1/runs/${run}/project`, a.pat))).toEqual([200, { projectRef: w.projectRef, environment: "dev" }]);
  expect({ unknown: await said(call("GET", "/api/v1/runs/run_nothing/project", a.pat)) }).toMatchSnapshot("where");
  const me = await must(call("GET", "/api/v1/whoami", w.key));
  expect([me.slug, me.type, me.paused, me.archivedAt, me.branchName, me.project.externalRef, Object.keys(me).sort(), Object.keys(me.project).sort(), Object.keys(me.organization).sort()]).toEqual([
    "dev", "DEVELOPMENT", false, null, null, w.projectRef,
    ["archivedAt", "branchName", "createdAt", "id", "organization", "paused", "project", "shortcode", "slug", "type", "updatedAt", "userId"], ["externalRef", "id", "name", "slug"], ["id", "slug", "title"],
  ]);
}, 30_000);

test("a server of one's own signs no OIDC tokens, whoever asks", async () => {
  for (const key of [a.devKey, "nobody"]) {
    const res = await fetch(`${TARGET.url}/api/v1/auth/oidc/token`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ audience: "x" }) });
    expect([res.status, await res.json()]).toEqual([503, { error: "External OIDC is only available on Trigger.dev Cloud", code: "OIDC_UNAVAILABLE" }]);
  }
});
