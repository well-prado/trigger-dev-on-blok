// What scripts and older clients do to a project through the API: rename it, delete it, give it a new key, read a version's code
// and the commit a run came from, act through a token that ends by itself.
import { expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { deployer } from "./deployer.ts";
import { account } from "./target.ts";
import { call, must, newProject, startWorker, type Answer } from "./worker.ts";

const a = account();
const claimsOf = (token: string) => JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString());
/** A status and what was said, without the words of the validator. */
const said = async (answer: Promise<Answer>) => {
  const { status, body } = await answer;
  if (body?.issues) delete body.issues;
  return [status, body];
};

test("a project gets another name, and goes", async () => {
  const { projectRef } = await newProject("Shop");
  const path = `/api/v1/projects/${projectRef}`;
  const { id } = await must(call("GET", path, a.pat));
  const key = (await must(call("GET", `${path}/dev`, a.pat))).apiKey;
  expect(await must(call("PATCH", path, a.pat, { name: "  Other shop " }))).toEqual({ id, name: "Other shop" });
  expect((await must(call("GET", path, a.pat))).name).toBe("Other shop");
  expect({
    empty: await said(call("PATCH", path, a.pat, { name: " " })),
    long: await said(call("PATCH", path, a.pat, { name: "x".repeat(256) })),
    none: await said(call("PATCH", path, a.pat, {})),
    nothing: await said(call("PATCH", path, a.pat)),
    unknown: await said(call("PATCH", "/api/v1/projects/proj_nothing", a.pat, { name: "A" })),
    byKey: await said(call("PATCH", path, key, { name: "A" })),
    unknownGone: await said(call("DELETE", "/api/v1/projects/proj_nothing", a.pat)),
    goneByKey: await said(call("DELETE", path, key)),
  }).toMatchSnapshot();

  expect((await call("GET", "/api/v1/runs", key)).status).toBe(200);
  expect(await must(call("DELETE", path, a.pat))).toEqual({ id });
  expect([(await call("GET", path, a.pat)).status, (await call("DELETE", path, a.pat)).status, (await call("GET", "/api/v1/runs", key)).status]).toEqual([404, 404, 401]);
}, 30_000);

test("the root key of an environment is not changed through the API, for no one is shown it any more", async () => {
  const { projectRef } = await newProject("Keys");
  const path = (stage: string) => `/api/v1/projects/${projectRef}/${stage}/regenerate-api-key`;
  const { apiKey: key } = await must(call("GET", `/api/v1/projects/${projectRef}/dev`, a.pat));
  expect({
    dev: await said(call("POST", path("dev"), a.pat)),
    prod: await said(call("POST", path("prod"), a.pat, { revokeImmediately: true })),
    byKey: await said(call("POST", path("dev"), key, {})),
    noStage: await said(call("POST", path("nowhere"), a.pat, {})),
    noProject: await said(call("POST", "/api/v1/projects/proj_nothing/dev/regenerate-api-key", a.pat, {})),
    branch: await said(call("POST", path("dev"), a.pat, {}, { "x-trigger-branch": "main" })),
    wrong: await said(call("POST", path("dev"), a.pat, { revokeImmediately: "yes" })),
  }).toMatchSnapshot();
  expect((await call("GET", "/api/v1/runs", key)).status).toBe(200);
}, 30_000);

test("a version of the code, with its tasks and the files they are in", async () => {
  const w = await startWorker([{ id: "plain" }]);
  const file = (filePath: string, text: string, taskIds: string[]) => ({ filePath, contents: deflateSync(text).toString("base64"), contentHash: `${crypto.randomUUID()}`, taskIds });
  const files = [file("src/mail.ts", 'export const a = "é";\n', ["email", "report"]), file("src/other.ts", "// nothing", [])];
  const { version, id } = await w.register(
    [{ id: "email", filePath: "src/mail.ts", exportName: "email", queue: { name: "mail", concurrencyLimit: 2 } } as never, { id: "report", filePath: "src/mail.ts", exportName: "report", retry: { maxAttempts: 7 }, triggerSource: "schedule" } as never],
    undefined,
    { sourceFiles: files },
  );
  const path = (at: string, stage = "dev") => `/api/v1/projects/${w.projectRef}/background-workers/${stage}/${at}`;
  const body = await must(call("GET", path(version), a.pat));
  expect([body.id, body.version, Date.parse(body.createdAt) > 0, Date.parse(body.updatedAt) > 0]).toEqual([id, version, true, true]);
  expect(body.files.map((one: any) => one.contentHash).sort()).toEqual(files.map((one) => one.contentHash).sort());
  const by = (key: string) => (x: any, y: any) => (x[key] < y[key] ? -1 : 1);
  expect({
    ...body, id: "id", version: "version", contentHash: "hash", createdAt: "time", updatedAt: "time",
    tasks: body.tasks.toSorted(by("id")),
    files: body.files.map((one: any) => ({ ...one, id: one.id.split("_")[0], contentHash: "hash", tasks: one.tasks.toSorted() })).toSorted(by("filePath")),
  }).toMatchSnapshot("version");
  // A key opens its own environment, whatever stage the address says.
  expect([(await must(call("GET", path(version), w.key))).id, (await must(call("GET", path(version, "prod"), w.key))).id]).toEqual([id, id]);
  expect({
    unknown: await said(call("GET", path("20200101.1"), a.pat)),
    current: await said(call("GET", path("current"), a.pat)),
    noStage: await said(call("GET", path(version, "nowhere"), a.pat)),
    noProject: await said(call("GET", `/api/v1/projects/proj_nothing/background-workers/dev/${version}`, a.pat)),
    badKey: await said(call("GET", path(version), "tr_dev_nothing")),
  }).toMatchSnapshot("refused");
}, 30_000);

test("a deployment is finished without a stream, as older CLIs do, and a run tells the commit it came from", async () => {
  const d = await deployer();
  const git = { commitSha: "0123456789abcdef0123456789abcdef01234567", commitMessage: "Add a task", commitAuthorName: "Ann", commitRef: "main", dirty: true, remoteUrl: "https://github.com/acme/shop.git", source: "local", pullRequestNumber: 7 };
  const path = (id: string, version = "v1") => `/api/${version}/deployments/${id}/finalize`;

  const first = await must(d.initialize({ gitMeta: git }));
  expect(await said(d.call("POST", path(first.id), {}))).toMatchSnapshot("not built");
  const made = await must(d.initialize({ gitMeta: git }));
  await must(d.index(made.id, [{ id: "one" }]));
  expect(await said(d.call("POST", path(made.id), { skipPromotion: "yes" }))).toMatchSnapshot("wrong");
  expect(await said(d.call("POST", path(made.id), {}))).toEqual([200, { id: made.id }]);
  expect((await must(d.read(made.id))).status).toBe("DEPLOYED");
  const second = await must(d.initialize());
  await must(d.index(second.id, [{ id: "one" }]));
  expect(await said(d.call("POST", path(second.id, "v2"), { skipPromotion: true }))).toEqual([200, { id: second.id }]);
  expect(await said(d.call("POST", path(second.id, "v2"), {}))).toEqual([200, { id: second.id }]);

  const of = (run: string, stage = "prod") => `/api/v1/projects/${d.projectRef}/${stage}/runs/${run}/commit`;
  const run = await d.trigger("one", { lockToVersion: made.version });
  const commit = await must(call("GET", of(run), a.pat));
  expect([commit.runId, commit.version, commit.shortCode, Date.parse(commit.deployedAt) > 0]).toEqual([run, made.version, made.shortCode, true]);
  expect({ sha: commit.sha, dirty: commit.dirty, git: commit.git }).toMatchSnapshot("commit");
  const none = await d.trigger("one", { lockToVersion: second.version });
  expect({
    none: await said(call("GET", of(none), a.pat)),
    unknown: await said(call("GET", of("run_nothing"), a.pat)),
    elsewhere: await said(call("GET", of(run, "dev"), a.pat)),
    noStage: await said(call("GET", of(run, "nowhere"), a.pat)),
    noProject: await said(call("GET", `/api/v1/projects/proj_nothing/prod/runs/${run}/commit`, a.pat)),
    byKey: await said(call("GET", of(run), d.secretKey)),
  }).toMatchSnapshot("no commit");
}, 60_000);

test("a deployment is told the variables its build synced", async () => {
  const d = await deployer();
  const { id } = await must(d.initialize());
  const report = (body: unknown, to = id) => said(d.call("POST", `/api/v1/deployments/${to}/build-env-var-report`, body));
  expect({
    names: await report({ synced: ["A_KEY"], syncedParent: ["B_KEY"] }),
    none: await report({}),
    unknown: await report({}, "deployment_nothing"),
    value: await report({ synced: ["A_KEY=1"] }),
    large: (await report({ synced: Array.from({ length: 300 }, (_, i) => `${i}${"x".repeat(1000)}`) }))[0],
  }).toMatchSnapshot();
}, 30_000);

test("a batch of one task, as the first SDKs send it", async () => {
  const w = await startWorker([{ id: "one" }]);
  const path = "/api/v1/tasks/one/batch";
  const res = await fetch(new URL(path, a.url), {
    method: "POST",
    headers: { authorization: `Bearer ${w.key}`, "content-type": "application/json" },
    body: JSON.stringify({ items: [{ payload: { n: 1 }, options: { tags: ["a"], payloadType: "application/json" } }, { payload: '{"n":2}' }] }),
  });
  const made = (await res.json()) as { batchId: string; runs: string[] };
  expect([res.status, Object.keys(made).sort(), made.runs.length, made.batchId.startsWith("batch_")]).toEqual([200, ["batchId", "runs"], 2, true]);
  expect(claimsOf(res.headers.get("x-trigger-jwt")!).scopes).toEqual([`read:batch:${made.batchId}`]);
  const runs = await Promise.all(made.runs.map((id) => w.read(id)));
  expect(runs.map((run) => [run.taskIdentifier, run.payload, run.tags])).toMatchSnapshot("runs");
  expect((await must(call("GET", `/api/v1/batches/${made.batchId}`, w.key))).runCount).toBe(2);

  const items = (n: number) => ({ items: Array.from({ length: n }, () => ({ payload: {} })) });
  expect({
    none: await said(call("POST", path, w.key, items(0))),
    many: await said(call("POST", path, w.key, items(501))),
  }).toMatchSnapshot("refused");
  expect((await call("POST", path, w.key, {})).status).toBe(400);
  expect((await call("POST", path, a.pat, items(1))).status).toBe(401);
}, 30_000);

test("a token that acts as a person and ends by itself", async () => {
  const w = await startWorker([{ id: "one" }]);
  const mint = (body?: object, as = a.pat) => call("POST", "/api/v1/auth/user-actor-token", as, body);
  const { token, expiresInSeconds, ...rest } = await must(mint({ client: "an agent" }));
  expect([rest, expiresInSeconds, token.startsWith("tr_uat_")]).toEqual([{}, 3600, true]);
  expect((await must(mint())).expiresInSeconds).toBe(3600);
  expect((await must(mint({ ttlSeconds: 60 }))).expiresInSeconds).toBe(60);

  // It does what its person does, on the routes of a person.
  const project = `/api/v1/projects/${w.projectRef}`;
  const org = (await must(call("GET", project, a.pat))).organization.slug;
  const ways = (as: string) => ({
    projects: call("GET", "/api/v1/projects", as),
    project: call("GET", project, as),
    key: call("GET", `${project}/dev`, as),
    version: call("GET", `${project}/dev/workers/current`, as),
    jwt: call("POST", `${project}/dev/jwt`, as, { claims: { scopes: ["read:runs"] } }),
    wideJwt: call("POST", `${project}/dev/jwt`, as, { claims: { scopes: ["write:runs"] } }),
    rename: call("PATCH", project, as, { name: "By a token" }),
    organizations: call("GET", "/api/v1/orgs", as),
    members: call("GET", `/api/v1/orgs/${org}/members`, as),
    invite: call("POST", `/api/v1/orgs/${org}/invites`, as, { emails: ["someone@example.com"] }),
    environments: call("GET", `${project}/environments`, as),
    session: call("POST", `${project}/dev-worker-session`, as),
    alerts: call("GET", `${project}/monitoring-alerts?environment=dev`, as),
    another: mint({}, as),
    runs: call("GET", "/api/v1/runs", as),
    whoami: call("GET", "/api/v2/whoami", as),
    notThis: call("POST", `${project}/dev/regenerate-api-key`, as, {}),
  });
  const statuses = async (as: string) => Object.fromEntries(await Promise.all(Object.entries(ways(as)).map(async ([name, answer]) => [name, (await answer).status])));
  expect(await statuses(token)).toMatchSnapshot("as the person");
  const { token: less } = await must(mint({ cap: ["read:runs"] }));
  expect(await statuses(less)).toMatchSnapshot("only reading runs");
  const missing = { rename: call("PATCH", project, less, { name: "A" }), jwt: call("POST", `${project}/dev/jwt`, less, { claims: { scopes: ["read:runs"] } }), version: call("GET", `${project}/dev/workers/current`, less), commit: call("GET", `${project}/dev/runs/run_1/commit`, less) };
  expect(Object.fromEntries(await Promise.all(Object.entries(missing).map(async ([name, answer]) => [name, await said(answer)])))).toMatchSnapshot("what is missing");
  // The token a reader gets for an environment only reads.
  const { token: narrow } = await must(call("POST", `${project}/dev/jwt`, token, { claims: { scopes: ["read:runs", "write:runs"] } }));
  const { token: plain } = await must(call("POST", `${project}/dev/jwt`, token, {}));
  expect([claimsOf(narrow).scopes, claimsOf(plain).scopes, claimsOf(narrow).act.client]).toMatchSnapshot("what it gives away");

  expect({
    long: await said(mint({ ttlSeconds: 7 * 24 * 3600 + 1 })),
    zero: await said(mint({ ttlSeconds: 0 })),
    noName: await said(mint({ client: "" })),
    byKey: await said(mint({}, w.key)),
    byToken: await said(mint({}, token)),
    spoiled: await said(call("GET", project, `${token.slice(0, -4)}AAAA`)),
  }).toMatchSnapshot("refused");
  // The one of a CLI login ends after a week without use, and what is made from it no later.
  const week = 7 * 24 * 3600;
  const { expiresInSeconds: longest } = await must(mint({ ttlSeconds: week }));
  expect(longest <= week && longest > week - 600).toBe(true);
}, 30_000);

test("the server says it is there", async () => {
  const res = await fetch(new URL("/healthcheck", a.url));
  expect([res.status, await res.text()]).toEqual([200, "OK"]);
});
