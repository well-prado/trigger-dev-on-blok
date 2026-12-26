// Alerts: a project's channels hear of runs that failed, of deployments and of errors that are news.
//   ALERTS_TO     an address of this machine that the server may call (it refuses private ones)
//   SLOW=1        also waits for the servers to look for new errors, which they do every 5 minutes
import { afterAll, beforeAll, expect, test } from "bun:test";
import { webhooks } from "@trigger.dev/sdk";
import { deployer } from "./deployer.ts";
import { supervisor } from "./supervisor.ts";
import { account, TARGET } from "./target.ts";
import { call, until } from "./worker.ts";

type Got = { path: string; headers: Headers; text: string; body: any };
const got: Got[] = [];
let refusals = 0;
const receiver = Bun.serve({
  port: 0,
  hostname: "0.0.0.0",
  async fetch(request) {
    const text = await request.text();
    const path = new URL(request.url).pathname;
    got.push({ path, headers: request.headers, text, body: JSON.parse(text) });
    return new Response("", { status: path === "/refuses" && refusals++ < 2 ? 500 : 200 });
  },
});
const here = `http://${process.env.ALERTS_TO ?? "44.44.44.44"}:${receiver.port}`;
const at = (path: string) => got.filter((one) => one.path === path);
const TIME = expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
const ID = expect.stringMatching(/^[\w-]+$/);
const boom = (message = "boom") => ({ type: "BUILT_IN_ERROR", name: "Error", message, stackTrace: `Error: ${message}\n    at run (src/tasks.ts:3:9)` });
const since = new Date();
let d: Awaited<ReturnType<typeof deployer>>;

const make = (body: object, ref = d.projectRef, key = d.pat) => call("POST", `/api/v1/projects/${ref}/alertChannels`, key, body);
const hook = (path: string, alertTypes: string[], more: object = {}) => make({ name: path, alertTypes, channel: "webhook", channelData: { url: `${here}${path}`, secret: "shh" }, ...more });
async function fail(task: string, error: object = boom(), options: object = {}) {
  const id = await d.trigger(task, options);
  const { snapshot } = await supervisor.begin(id);
  await supervisor.end(id, snapshot, { ok: false, error });
  return id;
}
const mailed = (subject: string) => until(() => TARGET.mails(since), (text) => text.includes(subject), 20_000);
/** What every alert says of where it comes from. */
const place = () => ({
  environment: { id: ID, type: "PRODUCTION", slug: "prod" },
  organization: { id: ID, slug: expect.stringMatching(/^workers-/), name: expect.stringMatching(/^Workers /) },
  project: { id: ID, ref: d.projectRef, slug: expect.any(String), name: expect.stringMatching(/^Deployer /) },
});

beforeAll(async () => {
  d = await deployer();
  await d.deploy([{ id: "pay", retry: { maxAttempts: 1 } }]);
}, 60_000);
afterAll(() => receiver.stop(true));

test("a channel is made, and the caller's own key changes it", async () => {
  const made = await hook("/none", ["run_failure", "attempt_failure"], { environmentTypes: ["STAGING"] });
  expect(made).toEqual({ status: 200, body: { id: expect.stringMatching(/^alert_channel_\w+$/), name: "/none", alertTypes: ["run_failure", "attempt_failure"], channel: "webhook", channelData: { url: `${here}/none`, secret: "shh" } } });
  // One just like it is the same one, and another secret makes another.
  expect((await hook("/none", ["run_failure", "attempt_failure"], { environmentTypes: ["STAGING"] })).body.id).toBe(made.body.id);
  expect((await hook("/none", ["run_failure", "attempt_failure"], { environmentTypes: ["STAGING"], channelData: { url: `${here}/none`, secret: "other" } })).body.id).not.toBe(made.body.id);

  const mail = { name: "Mail", alertTypes: [], channel: "email", channelData: { email: "someone@example.com" }, deduplicationKey: "mine" };
  const first = await make(mail);
  expect(first.body).toEqual({ id: expect.any(String), name: "Mail", alertTypes: [], channel: "email", channelData: { email: "someone@example.com" }, deduplicationKey: "mine" });
  const { body } = await make({ ...mail, name: "Hook", channel: "webhook", channelData: { url: `${here}/none` } });
  expect(body).toEqual({ id: first.body.id, name: "Hook", alertTypes: [], channel: "webhook", channelData: { url: `${here}/none`, secret: expect.stringMatching(/^[\w-]{21}$/) }, deduplicationKey: "mine" });
});

test("what is no channel is refused", async () => {
  const bad = async (body: object) => {
    const { status, body: answer } = await make({ name: "x", alertTypes: ["run_failure"], ...body });
    return [status, answer.error];
  };
  const url = (text: string) => bad({ channel: "webhook", channelData: { url: text } });
  expect(await bad({ channel: "email", channelData: {} })).toEqual([422, "Email is required"]);
  expect(await bad({ channel: "webhook", channelData: {} })).toEqual([422, "webhook url is required"]);
  expect(await url("nope")).toEqual([422, "Webhook URL is not a valid URL"]);
  expect(await url("ftp://example.com/x")).toEqual([422, "Webhook URL must use http or https (got ftp:)"]);
  expect(await url("http://localhost/x")).toEqual([422, "Webhook URL host is not allowed: localhost"]);
  expect(await url("http://10.0.0.1/x")).toEqual([422, "Webhook URL points at a private/loopback/link-local address: 10.0.0.1"]);
  expect(await url("http://[::1]/x")).toEqual([422, "Webhook URL points at a private/loopback/link-local address: [::1]"]);
  for (const wrong of [{ channel: "slack", channelData: {} }, { channel: "email" }, { channel: "email", channelData: { email: "a@b.com" }, alertTypes: ["nothing"] }, { channel: "email", channelData: { email: "a@b.com" }, environmentTypes: ["DEVELOPMENT"] }])
    expect(await bad(wrong)).toEqual([400, "Invalid request body"]);
  const right = { name: "x", alertTypes: ["run_failure"], channel: "email", channelData: { email: "a@b.com" } };
  expect(await make(right, "proj_nothing")).toEqual({ status: 422, body: { error: "Project not found" } });
  expect((await make(right, d.projectRef, d.secretKey)).status).toBe(401);
});

test("a run that fails is told once to each channel that asks, signed", async () => {
  await Promise.all([hook("/runs", ["run_failure"]), hook("/refuses", ["run_failure"]), hook("/staging", ["run_failure"], { environmentTypes: ["STAGING"] })]);
  await make({ name: "Mail", alertTypes: ["run_failure"], channel: "email", channelData: { email: "runs@example.com" } });
  const id = await fail("pay", boom("Order 7 was refused by the bank of the customer"), { tags: ["x"], idempotencyKey: "k-1" });

  // One that answers with an error is told again.
  await until(async () => at("/refuses").length, (count) => count === 3, 30_000);
  expect(at("/refuses").map(({ body }) => body.id)).toEqual(Array(3).fill(at("/refuses")[0]!.body.id));
  expect([at("/runs").length, at("/staging").length, at("/none").length]).toEqual([1, 0, 0]);

  const [{ body, headers, text }] = at("/runs") as [Got];
  expect(headers.get("content-type")).toBe("application/json");
  expect(body).toEqual({
    id: ID, created: TIME, webhookVersion: "v1", type: "alert.run.failed",
    object: {
      task: { id: "pay", filePath: "src/tasks.ts", exportName: "Unknown", version: expect.stringMatching(/^\d{8}\.1$/), sdkVersion: "4.9.10", cliVersion: "4.9.10" },
      run: {
        id, number: 0, status: "FAILED", createdAt: TIME, startedAt: TIME, completedAt: TIME, isTest: false, idempotencyKey: expect.any(String), tags: ["x"], error: boom("Order 7 was refused by the bank of the customer"),
        isOutOfMemoryError: false, machine: "small-1x", dashboardUrl: expect.stringMatching(new RegExp(`^https?://[^/]+/orgs/workers-[^/]+/projects/deployer-[^/]+/env/prod/runs/${id}$`)),
      },
      ...place(),
    },
  });
  // The official SDK takes it as its own.
  const event = await webhooks.constructEvent(new Request(here, { method: "POST", body: text, headers }), "shh");
  expect(event.type).toBe("alert.run.failed");

  const mail = await mailed(`Run ${id} failed for pay [`);
  expect(mail).toContain(`Run ${id} failed for pay [${body.object.task.version}.Prod] Order 7 was refused by the ...`);
  for (const said of ["runs@example.com", `[${body.object.organization.name}] Run`, "Order 7 was refused by the bank of the customer", `/projects/v3/${d.projectRef}/runs/${id}`]) expect(mail).toContain(said);
}, 60_000);

test("a deployment is told when it ends", async () => {
  await hook("/ends", ["deployment_success", "deployment_failure"]);
  await make({ name: "Ends", alertTypes: ["deployment_success", "deployment_failure"], channel: "email", channelData: { email: "ends@example.com" } });
  const well = await d.deploy([{ id: "pay", retry: { maxAttempts: 1 } }, { id: "ship" }]);
  await until(async () => at("/ends").length, (count) => count === 1);
  const gitMeta = { commitSha: "4eedc0e9339cd909d15328d30853be54479fbbf9", commitRef: "main", commitMessage: "Hi", commitAuthorName: "Ana", remoteUrl: "git@github.com:acme/app.git", dirty: false, provider: "github" };
  const bad = (await d.initialize({ gitMeta })).body;
  await d.call("POST", `/api/v1/deployments/${bad.id}/fail`, { error: { name: "BuildError", message: "no", stderr: "err" } });
  await until(async () => at("/ends").length, (count) => count === 2);

  const [first, second] = at("/ends").map(({ body }) => body);
  const task = (id: string) => ({ id, filePath: "src/tasks.ts", exportName: "@deprecated", triggerSource: "STANDARD" });
  expect(first).toEqual({
    id: ID, created: TIME, webhookVersion: "v1", type: "alert.deployment.success",
    object: { deployment: { id: well.id, status: "DEPLOYED", version: well.version, shortCode: well.shortCode, deployedAt: TIME }, tasks: expect.arrayContaining([task("pay"), task("ship")]), ...place() },
  });
  expect(second).toEqual({
    id: ID, created: TIME, webhookVersion: "v1", type: "alert.deployment.failed",
    object: {
      deployment: { id: bad.id, status: "FAILED", version: bad.version, shortCode: bad.shortCode, failedAt: TIME }, ...place(), error: { name: "BuildError", message: "no", stderr: "err" },
      git: { branch: "main", commitSha: "4eedc0e", commitMessage: "Hi", commitUrl: `https://github.com/acme/app/commit/${gitMeta.commitSha}`, branchUrl: "https://github.com/acme/app/tree/main", provider: "github" },
    },
  });
  const mail = await mailed(`Deployment ${bad.version} [Prod] failed: BuildError`);
  for (const said of ["ends@example.com", `Deployment ${well.version} [Prod] succeeded`, `Version ${well.version} successfully deployed 2 tasks in Prod`, `/projects/v3/${d.projectRef}/deployments/${bad.shortCode}`, "BuildError no"]) expect(mail).toContain(said);
}, 60_000);

test("mails about runs are few when many fail, and webhooks are not", async () => {
  const many = await deployer();
  await many.deploy([{ id: "burst", retry: { maxAttempts: 1 } }]);
  const [name, email] = ["Many", "many@example.com"];
  await make({ name, alertTypes: ["run_failure"], channel: "email", channelData: { email } }, many.projectRef);
  await make({ name, alertTypes: ["run_failure"], channel: "webhook", channelData: { url: `${here}/many` } }, many.projectRef);
  const ids = await Promise.all(Array.from({ length: 12 }, () => many.trigger("burst")));
  const begun = [];
  for (const id of ids) begun.push({ id, ...(await supervisor.begin(id)) });
  await Promise.all(begun.map(({ id, snapshot }) => supervisor.end(id, snapshot, { ok: false, error: boom() })));
  await until(async () => at("/many").length, (count) => count === 12, 30_000);
  await Bun.sleep(2_000);
  const told = (await TARGET.mails(since)).split("\n").filter((line) => ids.some((id) => new RegExp(`subject:.*Run ${id} failed`, "i").test(line))).length;
  expect(told).toBeGreaterThanOrEqual(5);
  expect(told).toBeLessThanOrEqual(7);
}, 90_000);

test.if(process.env.SLOW === "1")("an error that repeats is one group and one alert, and one more when it is back", async () => {
  await hook("/errors", ["error_group"]);
  await make({ name: "Errors", alertTypes: ["error_group"], channel: "email", channelData: { email: "errors@example.com" } });
  await Bun.sleep(1_500);
  for (const order of [12345, 67890, 24680]) await fail("pay", boom(`Order ${order} is late`));
  await until(async () => at("/errors").length, (count) => count > 0, 330_000);
  await Bun.sleep(3_000);
  const { data: groups } = (await call("GET", `/api/v1/errors?filter[search]=${encodeURIComponent("is late")}`, d.secretKey)).body;
  expect(groups).toMatchObject([{ count: 3, status: "unresolved" }]);
  const [group] = groups;
  expect(at("/errors").map(({ body }) => body)).toEqual([{
    id: expect.any(String), created: TIME, webhookVersion: "2025-01-01", type: "alert.error",
    object: {
      classification: "new_issue",
      error: { fingerprint: group.fingerprint, type: "Error", message: expect.stringMatching(/^Order \d+ is late$/), stackTrace: expect.stringMatching(/^Error: Order \d+ is late\n/), firstSeen: group.firstSeen, lastSeen: group.lastSeen, occurrenceCount: 3, taskIdentifier: "pay" },
      environment: { id: ID, name: "prod" }, organization: place().organization, project: place().project,
      dashboardUrl: expect.stringMatching(new RegExp(`^https?://[^/]+/orgs/workers-[^/]+/projects/deployer-[^/]+/env/prod/errors/${group.fingerprint}$`)),
    },
  }]);
  await mailed("New error: Error in pay [prod]");

  // It goes on, and nobody is told; it comes back after it was resolved, and they are.
  await call("POST", `/api/v1/errors/${group.id}/resolve`, d.secretKey, {});
  await Bun.sleep(1_500);
  for (const order of [1357, 2468]) await fail("pay", boom(`Order ${order} is late`));
  await until(async () => at("/errors").length, (count) => count > 1, 330_000);
  await Bun.sleep(3_000);
  expect(at("/errors").map(({ body }) => [body.object.classification, body.object.error.occurrenceCount])).toEqual([["new_issue", 3], ["regression", 5]]);
}, 720_000);
