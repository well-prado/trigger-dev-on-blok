// The tools of the MCP server that change what surrounds the runs: queues, schedules, errors, prompts, deployments, branches
// and projects. Each is approved first; mcp-changes.test.ts has what an approval is.
//   TARGET=blok bun account.ts && CHROMIUM=... TARGET=blok bun test mcp-settings.test.ts
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { agent, approveAndDo, ask, closeAgents, refusedTo } from "./agent.ts";
import { deployer } from "./deployer.ts";
import { closeBrowser, owner as signedIn } from "./page.ts";
import type { Browser } from "./person.ts";
import { call, must, startWorker, until } from "./worker.ts";

let owner: Awaited<ReturnType<typeof deployer>>;
let mine: Client;
let me: Browser;
const inProd = (args: object = {}) => ({ projectRef: owner.projectRef, environment: "prod", ...args });
const done = (name: string, args: object) => approveAndDo(mine, me, name, args);
const read = (path: string, key = owner.secretKey) => must(call("GET", path, key));
const refused = (name: string, args: object, why: RegExp) => refusedTo(mine, name, args, why);

beforeAll(async () => {
  owner = await deployer();
  await owner.deploy([{ id: "a", queue: { name: "mine", concurrencyLimit: 3 } }, { id: "s", triggerSource: "schedule" }], {}, {}, { queues: [{ name: "mine", concurrencyLimit: 3 }, { name: "spare" }] });
  [mine, me] = await Promise.all([agent(owner.pat), signedIn()]);
}, 60_000);
afterAll(() => Promise.all([closeAgents(), closeBrowser()]));

test("queues are paused, limited and put away", async () => {
  const queues = async () => (await read("/api/v1/queues")).data as any[];
  const queue = (await queues()).find((q) => q.name === "mine");
  const now = async () => (await queues()).find((q) => q.id === queue.id);
  const args = inProd({ queueId: queue.id });

  await refused("resume_queue", args, /not paused/);
  await done("pause_queue", args);
  expect((await now()).paused).toBe(true);
  await refused("pause_queue", args, /already paused/);
  await refused("archive_queue", args, /nothing changed/);
  await done("resume_queue", args);
  expect((await now()).paused).toBe(false);

  await refused("reset_queue_concurrency", args, /no concurrency override/);
  await refused("override_queue_concurrency", args, /Pass limit, percent or totalLimit/);
  await refused("override_queue_concurrency", { ...args, limit: 1, percent: 5 }, /percent on its own/);
  await refused("override_queue_concurrency", { ...args, limit: 90_000 }, /environment limit/);
  await done("override_queue_concurrency", { ...args, limit: 2 });
  expect((await now()).concurrency).toMatchObject({ current: 2, base: 3, override: 2 });
  await refused("override_queue_concurrency", { ...args, limit: 2 }, /already has this override/);
  await done("reset_queue_concurrency", args);
  expect((await now()).concurrencyLimit).toBe(3);

  await refused("pause_queue", inProd({ queueId: "queue_nothing" }), /not found/i);
}, 60_000);

test("an environment is paused and resumed", async () => {
  await refused("resume_environment", inProd(), /not paused/);
  await done("pause_environment", inProd());
  await refused("pause_environment", inProd(), /already paused/);
  await done("resume_environment", inProd());
}, 30_000);

test("schedules are made, changed, stopped and deleted", async () => {
  const text = await done("create_schedule", inProd({ taskId: "s", cron: "0 9 * * 1", timezone: "Asia/Tokyo", externalId: "acme", window: "30m", deduplicationKey: "weekly" }));
  const scheduleId = /sched_[a-z0-9]+/.exec(text)![0];
  const args = inProd({ scheduleId });
  const now = () => read(`/api/v1/schedules/${scheduleId}`);
  expect(await now()).toMatchObject({ task: "s", active: true, timezone: "Asia/Tokyo", externalId: "acme", window: "30m", deduplicationKey: "weekly", generator: { expression: "0 9 * * 1" } });
  await refused("create_schedule", inProd({ taskId: "s", cron: "0 9 * * 1", deduplicationKey: "weekly" }), /already exists/);
  await refused("create_schedule", inProd({ taskId: "a", cron: "0 9 * * 1" }), /not a scheduled task/);
  await refused("create_schedule", inProd({ taskId: "s", cron: "every day" }), /./);

  // What is left out stays, and null takes away.
  await refused("update_schedule", { ...args, cron: "0 9 * * 1" }, /already has these settings/);
  await done("update_schedule", { ...args, cron: "0 10 * * *", externalId: null });
  const after = await now();
  expect(after).toMatchObject({ timezone: "Asia/Tokyo", window: "30m", generator: { expression: "0 10 * * *" } });
  expect(after.externalId ?? null).toBeNull();

  await refused("activate_schedule", args, /already active/);
  await done("deactivate_schedule", args);
  expect((await now()).active).toBe(false);
  await done("activate_schedule", args);
  expect((await now()).active).toBe(true);
  await done("delete_schedule", args);
  expect((await call("GET", `/api/v1/schedules/${scheduleId}`, owner.secretKey)).status).toBe(404);
  await refused("delete_schedule", args, /not found/);
}, 60_000);

test("errors are resolved and ignored, task by task", async () => {
  const w = await startWorker([{ id: "x" }, { id: "y" }]);
  for (const task of ["x", "y"]) {
    const id = await w.trigger(task);
    const { snapshot } = await w.begin(id);
    await must(w.end(id, snapshot, { ok: false, error: { type: "BUILT_IN_ERROR", name: "Error", message: "no paper left", stackTrace: "Error: no paper left\n    at print (src/a.ts:1:1)" } }));
  }
  const groups = await until(async () => (await read("/api/v1/errors", w.key)).data as any[], (all) => all.length === 2, 40_000);
  expect(new Set(groups.map(({ id }) => id)).size).toBe(1);
  const args = { projectRef: w.projectRef, errorId: groups[0].id };
  const status = async () => Object.fromEntries((await read("/api/v1/errors", w.key)).data.map((group: any) => [group.taskIdentifier, group.status]));

  await refused("resolve_error", args, /more than one task/);
  await done("resolve_error", { ...args, taskIdentifier: "x", resolvedInVersion: "20250101.1" });
  expect(await status()).toEqual({ x: "resolved", y: "unresolved" });
  await done("ignore_error", { ...args, taskIdentifier: "y", totalOccurrences: 5, reason: "known" });
  expect(await status()).toEqual({ x: "resolved", y: "ignored" });
  await done("unresolve_error", { ...args, taskIdentifier: "x" });
  expect(await status()).toEqual({ x: "unresolved", y: "ignored" });
  await refused("unresolve_error", { ...args, taskIdentifier: "x" }, /already unresolved/);
  await refused("resolve_error", { ...args, errorId: "error_abc" }, /not found/);
}, 90_000);

test("prompts are overridden, and older versions come back", async () => {
  const w = await startWorker([]);
  const greeting = { id: "greeting", filePath: "src/p.ts", exportName: "greeting", content: "Hello", model: "gpt-1" };
  await w.register([{ id: "one" }], "a", { prompts: [greeting] });
  await w.register([{ id: "one" }], "b", { prompts: [{ ...greeting, content: "Hi" }] });
  const args = { projectRef: w.projectRef, slug: "greeting" };
  const now = async () => (await must(w.call("POST", "/api/v1/prompts/greeting", {}))).data;
  expect(await now()).toMatchObject({ text: "Hi", version: 2 });
  await done("promote_prompt_version", { ...args, version: 1 });
  expect(await now()).toMatchObject({ text: "Hello", version: 1 });
  await done("create_prompt_override", { ...args, textContent: "Yo", commitMessage: "shorter" });
  expect(await now()).toMatchObject({ text: "Yo", version: 3 });
  await done("update_prompt_override", { ...args, textContent: "Yo!" });
  expect(await now()).toMatchObject({ text: "Yo!", version: 3 });
  await done("remove_prompt_override", args);
  expect(await now()).toMatchObject({ text: "Hello" });
  await done("reactivate_prompt_override", { ...args, version: 3 });
  expect(await now()).toMatchObject({ text: "Yo!", version: 3 });
}, 90_000);

test("another deployment becomes the current one, and one being made is stopped", async () => {
  const other = await deployer();
  const [first, second] = [await other.deploy([{ id: "a" }]), await other.deploy([{ id: "a" }])];
  const args = { projectRef: other.projectRef, environment: "prod" };
  const code = async ({ id }: { id: string }) => (await must(other.read(id))).shortCode as string;
  const runsOn = async () => (await must(call("GET", `/api/v1/projects/${other.projectRef}/prod/workers/current`, other.pat))).worker.version;

  await refused("promote_deployment", { ...args, shortCode: await code(first) }, /older than the current/);
  await done("rollback_deployment", { ...args, shortCode: await code(first) });
  expect(await runsOn()).toBe(first.version);
  await refused("rollback_deployment", { ...args, shortCode: await code(second) }, /newer than the current/);
  await done("promote_deployment", { ...args, shortCode: await code(second) });
  expect(await runsOn()).toBe(second.version);
  await refused("cancel_deployment", { ...args, shortCode: await code(second) }, /cannot be canceled/);

  const building = await must(other.initialize());
  await done("cancel_deployment", { ...args, shortCode: await code(building) });
  expect((await must(other.read(building.id))).status).toBe("CANCELED");
}, 60_000);

test("branches are made and put away", async () => {
  const args = { projectRef: owner.projectRef, environment: "dev", branchName: "feature/one" };
  const names = async () => (await ask(mine, "list_branches", { projectRef: owner.projectRef, environment: "dev" })).text;
  await done("create_branch", args);
  expect(await names()).toContain("feature/one");
  await refused("create_branch", args, /already exists/);
  await refused("create_branch", { ...args, branchName: "a..b" }, /[Ii]nvalid/);
  await done("archive_branch", args);
  expect(await names()).not.toContain("feature/one");
  await refused("archive_branch", { ...args, branchName: "nothing" }, /not found/);
}, 40_000);

test("a rule puts preview branches away, and a region is one of those there are", async () => {
  const { projectRef } = owner;
  await done("set_preview_auto_archive", { projectRef, days: 14, excludedBranches: ["main", "next"] });
  await refused("set_preview_auto_archive", { projectRef, days: 14 }, /already/);
  await refused("set_preview_auto_archive", { projectRef, days: 14, excludedBranches: ["next", "main"] }, /already/);
  await refused("set_preview_auto_archive", { projectRef, days: 14, excludedBranches: ["a..b"] }, /valid branch names/);
  await done("set_preview_auto_archive", { projectRef, days: null });
  await refused("set_default_region", { projectRef, region: "nowhere" }, /not available/);
}, 40_000);

test("a project is made, renamed and deleted", async () => {
  const { organization } = (await read("/api/v1/projects", owner.pat)).find((one: any) => one.externalRef === owner.projectRef);
  const projectRef = /proj_[a-z0-9]+/.exec(await done("create_project_in_org", { orgParam: organization.slug, name: "Shop" }))![0];
  const mineNow = async () => (await read("/api/v1/projects", owner.pat)).find((one: any) => one.externalRef === projectRef)?.name;
  expect(await mineNow()).toBe("Shop");
  await refused("rename_project", { projectRef, name: " a " }, /3 to 50/);
  await done("rename_project", { projectRef, name: " Store " });
  expect(await mineNow()).toBe("Store");
  await done("delete_project", { projectRef });
  expect(await mineNow()).toBeUndefined();
}, 40_000);
