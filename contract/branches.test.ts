// Preview branches, and development ones of a person: made, listed, worked in with the key of the environment above, archived.
import { expect, test } from "bun:test";
import { startDev } from "./dev.ts";
import { account } from "./target.ts";
import { call, must, newProject, until } from "./worker.ts";

const a = account();
const MASKED = /^(id|.*At|expires|apiKey|apiUrl|token|projectId|projectRef|environmentId|organizationId|externalRef|shortcode|shortCode|contentHash|imageReference|imageTag|userId|slug|version|region)$/;
/**
 * An answer without what differs from server to server. The reason a body is refused is each one's own, and so
 * is the word for a personal token.
 */
const plain = (value: any, key = ""): any => {
  if (Array.isArray(value)) return value.map((one) => plain(one)).sort((x, y) => (x?.name < y?.name ? -1 : 1));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).filter(([one]) => one !== "issues").map(([one, of]) => [one, plain(of, one)]));
  if (typeof value !== "string") return value;
  if (key === "error" && /^\s*[[{]|^The (env field|query string)/.test(value)) return "<refused>";
  if (value === "Invalid or Missing PAT") return "Invalid or Missing Access Token";
  return MASKED.test(key) || value.startsWith("Branches") ? `<${key}>` : value;
};
const said = async (answer: ReturnType<typeof call>) => {
  const { status, body } = await answer;
  return [status, plain(body)];
};

async function project() {
  const { projectRef } = await newProject("Branches");
  const path = `/api/v1/projects/${projectRef}`;
  const at = (branch?: string) => (branch === undefined ? {} : { "x-trigger-branch": branch });
  const p = {
    projectRef,
    path,
    pat: (method: string, more: string, body?: unknown, branch?: string) => call(method, path + more, a.pat, body, at(branch)),
    with: (key: string, method: string, url: string, body?: unknown, branch?: string) => call(method, url, key, body, at(branch)),
    make: (branch: string, env = "preview", more: object = {}) => p.pat("POST", "/branches", { branch, env, ...more }),
    names: async (env = "preview") => (await must(p.pat("GET", `/branches?env=${env}`))).branches.map((one: any) => one.name).sort(),
  };
  return p;
}

test("a person makes branches, lists them and archives them", async () => {
  const p = await project();
  const git = { provider: "github", source: "trigger_github_app", ref: "feature/one", commitSha: "a".repeat(40), commitMessage: "One", dirty: false };
  const seen: Record<string, unknown> = {};
  const see = async (name: string, answer: ReturnType<typeof call>) => (seen[name] = await said(answer));
  await see("none", p.pat("GET", "/branches"));
  await see("noneInDevelopment", p.pat("GET", "/branches?env=development"));
  await see("wrongEnv", p.pat("GET", "/branches?env=prod"));
  const first = await must(p.make("refs/heads/feature/one", "preview", { git }));
  expect(Object.keys(first).sort()).toEqual(["autoArchivedBranches", "id"]);
  expect((await must(p.make("feature/one"))).id).toBe(first.id);
  await see("onlyNew", p.make("feature/one", "preview", { createOnly: true }));
  await see("alike", p.make("feature-one", "preview", { createOnly: true }));
  await see("list", p.pat("GET", "/branches"));
  for (const [name, branch] of Object.entries({ empty: "", spaces: "a b", dots: "a..b", ref: "refs/odd/x", lock: "a.lock" })) await see(name, p.make(branch));
  await see("noEnv", p.pat("POST", "/branches", { branch: "x" }));
  await see("production", p.make("x", "production"));
  await see("devDefault", p.make("default", "development"));
  await must(p.make("mine", "development"));
  await see("development", p.pat("GET", "/branches?env=development"));
  const archive = (branch: string, env?: string) => p.pat("POST", "/branches/archive", { branch, env });
  await see("archiveUnknown", archive("nothing"));
  await see("archiveOfOtherKind", archive("mine"));
  await see("archive", archive("feature/one"));
  await must(archive("feature-one"));
  await see("archiveAgain", archive("refs/heads/feature/one"));
  await see("archiveMine", archive("mine", "development"));
  await see("archiveInvalid", archive("refs/odd/x"));
  expect([await p.names(), await p.names("development")]).toEqual([[], []]);
  // Its name is free again.
  expect((await must(p.make("feature/one"))).id).not.toBe(first.id);
  await see("unknownProject", call("POST", "/api/v1/projects/proj_nothing/branches", a.pat, { branch: "x", env: "preview" }));
  await see("unknownProjectList", call("GET", "/api/v1/projects/proj_nothing/branches", a.pat));
  await see("noToken", call("GET", `${p.path}/branches`, "nothing"));
  expect(seen).toMatchSnapshot();
}, 60_000);

test("the preview key works in the branch named beside it", async () => {
  const p = await project();
  const seen: Record<string, unknown> = {};
  const see = async (name: string, answer: ReturnType<typeof call>) => (seen[name] = await said(answer));
  const { apiKey: preview } = await must(p.pat("GET", "/preview"));
  const { apiKey: prod } = await must(p.pat("GET", "/prod"));
  await see("root", p.pat("GET", "/preview"));
  await see("rootUnknownBranch", p.pat("GET", "/preview", undefined, "feature/one"));
  await must(p.with(preview, "POST", `${p.path}/branches`, { branch: "feature/one", env: "preview" }));
  await see("byProdKey", p.with(prod, "POST", `${p.path}/branches`, { branch: "x", env: "preview" }));
  await see("developmentByPreviewKey", p.with(preview, "POST", `${p.path}/branches`, { branch: "x", env: "development" }));
  await see("otherProject", p.with(preview, "POST", `/api/v1/projects/proj_nothing/branches`, { branch: "x", env: "preview" }));
  await see("listByKey", p.with(preview, "GET", `${p.path}/branches`));
  const inBranch = await must(p.pat("GET", "/preview", undefined, "feature/one"));
  expect(inBranch.apiKey === preview).toBe(true);
  await see("env", p.with(preview, "GET", `${p.path}/preview`, undefined, "feature/one"));
  // Variables: the branch's own win over those of the environment above.
  const vars = `${p.path}/envvars/preview`;
  await see("setRoot", p.with(preview, "POST", vars, { name: "WHERE", value: "above" }));
  await must(p.pat("POST", "/envvars/preview", { name: "BOTH", value: "above" }));
  await must(p.pat("POST", "/envvars/preview", { name: "ABOVE", value: "above" }));
  await see("setInBranch", p.with(preview, "POST", vars, { name: "BOTH", value: "branch" }, "feature/one"));
  await see("readInBranch", p.with(preview, "GET", vars, undefined, "feature/one"));
  await see("readOne", p.with(preview, "GET", `${vars}/ABOVE`, undefined, "feature/one"));
  await see("changeInBranch", p.pat("PUT", "/envvars/preview/ABOVE", { value: "changed" }, "feature/one"));
  await see("deleteInBranch", p.pat("DELETE", "/envvars/preview/BOTH", undefined, "feature/one"));
  await see("readAfter", p.pat("GET", "/envvars/preview", undefined, "feature/one"));
  const { variables } = await must(p.with(preview, "GET", `${p.path}/envvars`, undefined, "feature/one"));
  seen.given = { ABOVE: variables.ABOVE, BOTH: variables.BOTH, TRIGGER_PREVIEW_BRANCH: variables.TRIGGER_PREVIEW_BRANCH, sameKey: variables.TRIGGER_SECRET_KEY === preview };
  await see("readAbove", p.pat("GET", "/envvars/preview"));
  // Runs.
  const trigger = (branch?: string, key = preview) => p.with(key, "POST", "/api/v1/tasks/one/trigger", { payload: {} }, branch);
  await see("noBranch", trigger());
  await see("unknownBranch", trigger("nothing"));
  await see("otherKey", trigger("feature/one", prod));
  const run = await must(trigger("feature/one"));
  await see("run", p.with(preview, "GET", `/api/v3/runs/${run.id}`, undefined, "feature/one"));
  await see("runOutside", p.with(preview, "GET", `/api/v3/runs/${run.id}`));
  await see("runsOfProject", p.pat("GET", `/runs?filter[env]=preview`));
  await see("findProject", call("GET", `/api/v1/runs/${run.id}/project`, a.pat));
  await see("whoami", p.with(preview, "GET", "/api/v2/whoami", undefined, "feature/one"));
  await see("runArchive", p.with(preview, "POST", `${p.path}/branches/archive`, { branch: "feature/one" }));
  await see("afterArchive", trigger("feature/one"));
  expect(seen).toMatchSnapshot();
}, 60_000);

test("a branch is deployed to, and a development one has a session of its own", async () => {
  const p = await project();
  await must(p.make("feature/two"));
  await must(p.make("mine", "development"));
  const seen: Record<string, unknown> = {};
  const see = async (name: string, answer: ReturnType<typeof call>) => (seen[name] = await said(answer));
  await see("deployKeyWithoutBranch", p.pat("POST", "/preview/deploy-key"));
  await see("deployKeyUnknown", p.pat("POST", "/preview/deploy-key", undefined, "nothing"));
  const { apiKey: key } = await must(p.pat("POST", "/preview/deploy-key", undefined, "feature/two"));
  const start = { contentHash: "c", type: "MANAGED", runtime: "node-24", isLocalBuild: true, supportsInstanceBaseImages: true };
  await see("deployAbove", p.with(key, "POST", "/api/v1/deployments", start));
  const made = await must(p.with(key, "POST", "/api/v1/deployments", start, "feature/two"));
  await see("deployment", p.with(key, "GET", `/api/v1/deployments/${made.id}`, undefined, "feature/two"));
  await see("deploymentAbove", p.with(key, "GET", `/api/v1/deployments/${made.id}`));

  await see("sessionUnknown", p.pat("POST", "/dev-worker-session", undefined, "nothing"));
  await see("sessionInvalid", p.pat("POST", "/dev-worker-session", undefined, "refs/odd/x"));
  const { apiKey: cli } = await must(p.pat("POST", "/dev-worker-session", undefined, "mine"));
  const { apiKey: dev } = await must(p.pat("GET", "/dev"));
  const metadata = { packageVersion: "4.9.10", cliPackageVersion: "4.9.10", contentHash: "h", sourceFiles: [], queues: [], tasks: [{ id: "one", filePath: "src/t.ts", entryPoint: "src/t.mjs" }] };
  for (const branch of ["mine", undefined]) await see(`register ${branch}`, p.with(cli, "POST", `${p.path}/background-workers`, { localOnly: true, engine: "V2", supportsLazyAttempts: true, metadata }, branch));
  const inMine = await must(p.with(dev, "POST", "/api/v1/tasks/one/trigger", { payload: {} }, "mine"));
  const above = await must(p.with(dev, "POST", "/api/v1/tasks/one/trigger", { payload: {} }, "default"));
  const taken = await until(async () => (await must(p.with(cli, "POST", "/engine/v1/dev/dequeue", { currentWorker: "", oldWorkers: [] }, "mine"))).dequeuedMessages, (all) => all.length > 0);
  expect(taken.map((one: any) => one.run.friendlyId)).toEqual([inMine.id]);
  expect(above.id).not.toBe(inMine.id);
  await see("devStatus", p.pat("GET", "/dev-status", undefined, "mine"));
  await see("jwt", p.pat("POST", "/dev/jwt", { claims: { scopes: ["read:runs"] } }, "nothing"));
  await see("list", p.pat("GET", "/branches?env=development"));
  expect(seen).toMatchSnapshot();
}, 60_000);

test("`trigger dev` of the official CLI works in a branch, and a task's own calls stay in it", async () => {
  const branch = `mine/${crypto.randomUUID().slice(0, 8)}`;
  const dev = await startDev("example", { TRIGGER_DEV_BRANCH: branch });
  try {
    const at = { "x-trigger-branch": branch };
    const { id } = await must(call("POST", "/api/v1/tasks/parent/trigger", a.devKey, { payload: { value: 2 } }, at));
    const run = await until(() => must(call("GET", `/api/v3/runs/${id}`, a.devKey, undefined, at)), (one) => one.isCompleted || one.isFailed, 40_000);
    expect([run.status, run.relatedRuns.children.map((one: any) => one.status).sort()]).toEqual(["COMPLETED", ["COMPLETED", "FAILED"]]);
    expect((await call("GET", `/api/v3/runs/${id}`, a.devKey)).status).toBe(404);
    const { branches } = await must(call("GET", `/api/v1/projects/${a.projectRef}/branches?env=development`, a.pat));
    expect(branches.find((one: any) => one.name === branch)?.isConnected).toBe(true);
  } finally {
    await dev.stop();
    await call("POST", `/api/v1/projects/${a.projectRef}/branches/archive`, a.pat, { branch, env: "development" });
  }
}, 100_000);
