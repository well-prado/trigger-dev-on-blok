// Every action of the dashboard, pressed in a browser. Needs an account with the history of dashboard-scenario.ts:
//   TARGET=blok bun account.ts && TARGET=blok bun dashboard-scenario.ts && TARGET=blok bun test dashboard.test.ts
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { configure, envvars, queues, runs, schedules, tasks, wait } from "@trigger.dev/sdk";
import type { Page } from "playwright-core";
import { startAssistant } from "./assistant.ts";
import { becomes, closeBrowser, open, owner, says, troubles, visitorPage } from "./page.ts";
import { deployer } from "./deployer.ts";
import { Browser, api, cliToken, signIn } from "./person.ts";
import { call } from "./worker.ts";
import { TARGET, account } from "./target.ts";

const { org, projectRef, devKey, pat } = account();
const ids = JSON.parse(readFileSync(`.contract/scenario-${TARGET.name}.json`, "utf8")) as Record<string, string>;
const name = crypto.randomUUID().slice(0, 6);
const button = (page: Page, text: string | RegExp) => page.getByRole("button", { name: text });
let page: Page;
let env: string;

beforeAll(async () => {
  configure({ baseURL: TARGET.url, accessToken: devKey });
  page = await visitorPage((await owner()).cookies);
  const all = await api<{ externalRef: string; slug: string }[]>("GET", "/api/v1/projects", undefined, pat);
  env = `/orgs/${org}/projects/${all.find((p) => p.externalRef === projectRef)!.slug}/env/dev`;
  await open(page, env);
  // The first page of all asks who somebody is.
  if (page.url().includes("confirm-basic-details")) throw new Error("the account has no name yet");
}, 60_000);
// Each question asked on its page gets a name from it.
const model = startAssistant();
afterAll(async () => {
  model.stop();
  await closeBrowser();
});

test("a failed run says why, and runs again", async () => {
  await open(page, `${env}/runs/${ids.failed}`);
  await says(page, "it never works");
  await button(page, /^Replay run/).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Replay run/ }).click();
  await page.waitForURL((url) => url.pathname.includes("/runs/") && !url.pathname.includes(ids.failed!));
  const again = page.url().match(/runs\/(run_\w+)/)![1]!;
  expect((await runs.retrieve(again)).taskIdentifier).toBe("always-fails");
  await runs.cancel(again);
}, 30_000);

test("a run that waits is canceled", async () => {
  const { id } = await tasks.trigger("echo", { never: true }, { delay: "1h" });
  await open(page, `${env}/runs/${id}`);
  await button(page, /^Cancel run…/).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Cancel run/ }).click();
  await becomes(async () => (await runs.retrieve(id)).status, "CANCELED");
}, 30_000);

const dialog = (p: Page = page) => p.getByRole("dialog").last();
const press = (text: string | RegExp, p: Page = page) => dialog(p).getByRole("button", { name: text, exact: typeof text === "string" }).click();
/** The menu at the end of a row of a table. */
async function menuOf(row: string, item: string | RegExp) {
  const line = page.locator("tbody tr", { hasText: row }).first();
  // The menu a window was opened from stays when the window closes.
  await page.locator("[data-state=open].fixed").first().waitFor({ state: "hidden" });
  const menu = page.locator("[data-radix-popper-content-wrapper]");
  if (await menu.count()) {
    await page.keyboard.press("Escape");
    await menu.first().waitFor({ state: "detached" });
  }
  await line.hover();
  await line.getByRole("button").last().click();
  await menu.getByRole("button", { name: item }).first().click();
}

test("a test starts a run of a task", async () => {
  await open(page, `${env}/test/tasks/echo`);
  await button(page, /^Run test/).click();
  await page.waitForURL(/\/runs\/run_/);
  const id = page.url().match(/runs\/(run_\w+)/)![1]!;
  const run = await runs.retrieve(id);
  expect([run.taskIdentifier, run.isTest]).toEqual(["echo", true]);
  await runs.cancel(id);
}, 30_000);

test("a waitpoint is completed by hand", async () => {
  const token = await wait.createToken({ timeout: "1h" });
  await open(page, `${env}/waitpoints/tokens/${token.id}`);
  await button(page, "Complete waitpoint").click();
  await becomes(async () => (await wait.retrieveToken(token.id)).status, "COMPLETED");
}, 30_000);

test("a queue pauses, resumes and has a limit of its own", async () => {
  await queues.resume({ type: "task", name: "sleeps" });
  await open(page, `${env}/concurrency`);
  const queue = async () => await queues.retrieve({ type: "task", name: "sleeps" });
  await menuOf("sleeps", /^Pause/);
  await press(/^Pause/);
  await becomes(async () => (await queue()).paused, true);
  await menuOf("sleeps", /^Resume/);
  await press(/^Resume/);
  await becomes(async () => (await queue()).paused, false);
  await menuOf("sleeps", /^Override limit/);
  await dialog().getByRole("spinbutton").fill("3");
  await press(/^Override limit|^Save/);
  await becomes(async () => (await queue()).concurrencyLimit, 3);
  await queues.resetConcurrencyLimit({ type: "task", name: "sleeps" });
}, 40_000);

test("an environment pauses and resumes", async () => {
  await open(page, `${env}/concurrency`);
  await button(page, /^Pauses all runs/).click();
  await press(/^Pause/);
  await says(page, /paused/i);
  await page.reload();
  await button(page, /^Resume/).first().click();
  await press(/^Resume/);
  await button(page, /^Pauses all runs/).waitFor();
}, 40_000);

test("a schedule is made, changed, stopped and removed", async () => {
  await open(page, `${env}/schedules/new`);
  await page.getByRole("combobox").first().click();
  await page.getByRole("option", { name: "on-schedule" }).click();
  await page.locator('[name="cron"]').fill("*/5 * * * *");
  await page.locator('[name="externalId"]').fill(`ui-${name}`);
  await button(page, /^Create schedule/).click();
  const mine = async () => (await schedules.list({ perPage: 100 })).data.find((s) => s.externalId === `ui-${name}`);
  await becomes(async () => (await mine())?.generator.expression, "*/5 * * * *");
  const { id } = (await mine())!;
  await open(page, `${env}/schedules/${id}`);
  await button(page, /^Disable/).click();
  await becomes(async () => (await mine())?.active, false);
  await open(page, `${env}/schedules/edit/${id}`);
  await page.locator('[name="cron"]').fill("0 * * * *");
  await button(page, /^(Update|Save|Edit) schedule/).click();
  await becomes(async () => (await mine())?.generator.expression, "0 * * * *");
  await open(page, `${env}/schedules/${id}`);
  await button(page, /^Delete/).click();
  await press(/^Delete/);
  await becomes(mine, undefined);
}, 60_000);

test("a variable is added, changed and removed", async () => {
  const key = `UI_${name.toUpperCase()}`;
  const value = async () => (await envvars.list(projectRef, "dev")).find((v) => v.name === key)?.value;
  await open(page, `${env}/environment-variables/new`);
  await page.locator('[name="variables[0].key"]').fill(key);
  await page.locator('[name="variables[0].value"]').fill("one");
  await dialog().getByText("Readable").click();
  await press("Save");
  await becomes(value, "one");
  await open(page, `${env}/environment-variables/key/${key}`);
  await button(page, `Edit ${key} in Development`).click();
  await page.getByRole("textbox", { name: `${key} in Development` }).fill("two");
  await button(page, "Save").last().click();
  await becomes(value, "two");
  await button(page, `Delete ${key} in Development`).click();
  await press(/^Delete/);
  await becomes(value, undefined);
}, 60_000);

/** The answer of our own server to the press of a button. */
async function answers(does: () => Promise<unknown>, p: Page = page) {
  const [res] = await Promise.all([p.waitForResponse((r) => r.request().method() !== "GET"), does()]);
  return { status: res.status(), body: await res.text() };
}

test("a branch of dev is made and archived", async () => {
  await open(page, `${env}/dev-branches`);
  await button(page, /^New branch/).click();
  await dialog().getByRole("textbox").fill(`ui/${name}`);
  await press("Create branch");
  await page.waitForURL(/\/env\/dev/);
  await open(page, `${env}/dev-branches`);
  await menuOf(`ui/${name}`, "Archive branch");
  await press(/^Archive/);
  await says(page, /archived/i);
  await page.reload();
  await page.locator("tbody tr").first().waitFor();
  expect(await page.locator("tbody tr", { hasText: `ui/${name}` }).count()).toBe(0);
}, 40_000);

test("an API key works until it is revoked", async () => {
  await open(page, `${env}/apikeys`);
  await button(page, /^Create API key/).click();
  await dialog().locator('[name="name"]').fill(`ui ${name}`);
  await press(/^Create API key/);
  await says(page, "This key is only shown once.");
  await dialog().getByRole("button", { name: /copy/i }).first().click();
  const key = await page.evaluate(() => navigator.clipboard.readText());
  expect(key).toMatch(/^tr_dev_/);
  const works = async () => (await fetch(`${TARGET.url}/api/v1/runs`, { headers: { authorization: `Bearer ${key}` } })).status;
  expect(await works()).toBe(200);
  await open(page, `${env}/apikeys`);
  await page.getByRole("link", { name: `ui ${name}` }).first().click();
  await button(page, /^Revoke/).click();
  await press(/^Revoke/);
  await becomes(works, 401);
}, 40_000);

test("an API key works from the addresses it is limited to", async () => {
  const label = `office ${name}`;
  const addresses = () => dialog().getByLabel("Allowed IP addresses");
  await open(page, `${env}/apikeys`);
  await button(page, /^Create API key/).click();
  await dialog().locator('[name="name"]').fill(label);
  // Refused as it is typed: no one calls from there over the internet.
  await addresses().fill("10.0.0.0/8");
  await addresses().press("Enter");
  await dialog().getByText('"10.0.0.0/8" includes private or reserved addresses.').waitFor();
  await addresses().fill("203.0.113.0/24");
  await addresses().press("Enter");
  await press(/^Create API key/);
  await says(page, "This key is only shown once.");
  await dialog().getByRole("button", { name: /copy/i }).first().click();
  const key = await page.evaluate(() => navigator.clipboard.readText());
  // Both servers believe what a proxy in front of them says of who calls.
  const from = async (ip: string) => (await fetch(`${TARGET.url}/api/v1/runs`, { headers: { authorization: `Bearer ${key}`, "x-forwarded-for": ip } })).status;
  expect(await from("203.0.113.9")).toBe(200);
  expect(await from("198.51.100.1")).toBe(401);
  await open(page, `${env}/apikeys`);
  await page.locator("tbody tr", { hasText: label }).getByText("203.0.113.0/24").waitFor();
  await page.getByRole("link", { name: label }).first().click();
  await says(page, "203.0.113.9");
}, 40_000);

test("an error is ignored and resolved", async () => {
  await open(page, `${env}/errors`);
  const row = page.locator("tbody tr", { hasText: "it never works" }).first();
  await menuOf("it never works", "Ignored for 1 hour");
  await row.getByText("Ignored").waitFor();
  await menuOf("it never works", "Resolved");
  await row.getByText("Resolved").waitFor();
  await menuOf("it never works", "Unresolved");
  await row.getByText("Unresolved").waitFor();
}, 40_000);

test("a page becomes a favorite and stops being one", async () => {
  await open(page, `${env}/batches`);
  await button(page, /^Add Batches to favorites/).click();
  await button(page, /^(Remove|Edit) .*Batches/).first().waitFor();
  await open(page, `${env}/runs`);
  await page.getByRole("link", { name: "Batches" }).nth(1).waitFor();
  await open(page, `${env}/batches`);
  await button(page, /^(Remove|Edit) .*Batches/).first().click();
  await button(page, /^Add Batches to favorites/).waitFor();
}, 40_000);

test("the side menu hides an item, takes another order and goes back", async () => {
  await open(page, env);
  const models = page.getByRole("link", { name: "Models", exact: true });
  const above = async () => (await page.getByRole("button", { name: "Deployments", exact: true }).boundingBox())!.y < (await page.getByRole("button", { name: "Observability", exact: true }).boundingBox())!.y;
  const customize = async (...steps: string[]) => {
    await page.getByText("Observability", { exact: true }).first().hover();
    await page.getByRole("button", { name: "Sidebar options" }).first().click({ force: true });
    await button(page, "Customize sidebar").click();
    const window = page.getByRole("dialog");
    for (const step of steps) await window.getByRole("button", { name: step, exact: true }).click();
    await window.getByRole("button", { name: "Confirm" }).click();
    await window.waitFor({ state: "hidden" });
  };
  await customize("Reset", "Hide Models", "Move Deployments up");
  await open(page, env);
  expect([await models.count(), await above()]).toEqual([0, true]);
  await customize("Reset");
  await open(page, env);
  expect([await models.count(), await above()]).toEqual([1, false]);
}, 30_000);

test("a stream of a run shows what was written to it", async () => {
  await open(page, `${env}/runs/${ids.spoke}`);
  await page.getByText("streams.pipe()").first().click();
  await says(page, "good");
  await says(page, "morning");
}, 15_000);

test("an older deployment goes back to being the current one, and the newer after it", async () => {
  const d = await deployer({ projectRef, pat });
  const [old, last] = [await d.deploy([{ id: "greet" }]), await d.deploy([{ id: "greet" }])];
  const current = async () => (await d.call("GET", "/api/v1/deployments/current", undefined, d.secretKey)).body.version;
  await becomes(current, last.version);
  await open(page, `${env.replace(/dev$/, "prod")}/deployments`);
  await menuOf(old.version, /^Rollback/);
  await press(/^Rollback/);
  await becomes(current, old.version);
  await menuOf(last.version, /^Promote/);
  await press(/^Promote/);
  await becomes(current, last.version);
}, 60_000);

test("the page of a deployment names what its build synced and may not read", async () => {
  const [d, key] = [await deployer({ projectRef, pat }), `RUNS_${name.toUpperCase()}`];
  const { id, shortCode } = await d.deploy([{ id: "greet" }]);
  const address = `${env.replace(/dev$/, "prod")}/deployments/${shortCode}?tab=activity`;
  await open(page, address);
  await says(page, id);
  expect(await page.getByText("Skipped by sync").count()).toBe(0);
  await d.call("POST", `/api/v1/projects/${projectRef}/envvars/prod`, { name: key, value: "1", availability: { runs: true, builds: false } }, d.secretKey);
  await d.call("POST", `/api/v1/deployments/${id}/build-env-var-report`, { synced: [key, "OTHER"] });
  await open(page, address);
  await says(page, "Skipped by sync");
  await page.getByRole("link", { name: key }).waitFor();
  expect(await page.getByRole("link", { name: "OTHER", exact: true }).count()).toBe(0);
}, 40_000);

test("a chat is closed", async () => {
  const d = await deployer({ projectRef, pat });
  await d.deploy([{ id: "chat", triggerSource: "AGENT" } as any]);
  const { body } = await d.call("POST", "/api/v1/sessions", { type: "chat.agent", externalId: `ui-${name}`, taskIdentifier: "chat", triggerConfig: { basePayload: {} } }, d.secretKey);
  await open(page, `${env.replace(/dev$/, "prod")}/sessions/${body.id}`);
  await button(page, /^Close/).first().click();
  await press(/^Close session/);
  await becomes(async () => (await d.call("GET", `/api/v1/sessions/${body.id}`, undefined, d.secretKey)).body.closedAt !== null, true);
}, 60_000);

test("a value is copied from one environment to another", async () => {
  const key = `COPY_${name.toUpperCase()}`;
  await envvars.create(projectRef, "dev", { name: key, value: "here" });
  await open(page, `${env}/environment-variables/compare?left=dev&right=prod`);
  await says(page, key);
  await page.locator("tr, [role=row]", { hasText: key }).last().getByRole("button", { name: /copy .*prod|to prod/i }).first().click();
  await press(/^Add 1 value/);
  await becomes(async () => (await envvars.list(projectRef, "prod")).some((v) => v.name === key), true);
}, 40_000);

test("how a project is built is kept", async () => {
  const fields = { triggerConfigFilePath: "/apps/web/trigger.config.ts", installCommand: " pnpm install ", preBuildCommand: "" };
  await open(page, `${env}/settings/integrations`);
  const save = page.getByRole("button", { name: "Save" });
  await page.locator('[name="installCommand"]').fill("x".repeat(501));
  await save.click();
  await says(page, "Install command must not exceed 500 characters");
  for (const [field, value] of Object.entries(fields)) await page.locator(`[name="${field}"]`).fill(value);
  await save.click();
  await says(page, "Build settings updated successfully");
  await open(page, `${env}/settings/integrations`);
  const kept = () => Promise.all(Object.keys(fields).map((field) => page.locator(`[name="${field}"]`).inputValue()));
  expect(await kept()).toEqual(["apps/web/trigger.config.ts", "pnpm install", ""]);
  expect(await save.isDisabled()).toBe(true);
  // An empty field leaves it to be found out again.
  for (const field of Object.keys(fields)) await page.locator(`[name="${field}"]`).fill("");
  await save.click();
  await says(page, "Build settings updated successfully");
  await open(page, `${env}/settings/integrations`);
  expect(await kept()).toEqual(["", "", ""]);
}, 40_000);

const PAGES = ["", "/runs", "/sessions", "/errors", "/concurrency", "/deployments", "/branches", "/dev-branches", "/regions", "/limits", ...(TARGET.name === "official" ? [] : ["/concurrency-limits"]), "/apikeys", "/environment-variables", "/environment-variables/attention", "/environment-variables/compare", "/waitpoints/tokens", "/batches", "/alerts", "/schedules", "/test", "/bulk-actions", "/prompts", "/models", "/models/compare?models=gpt-4o,gpt-4o-mini", "/query", "/dashboards", "/dashboards/overview", "/dashboards/llm", "/webhooks", "/logs", "/settings/general", "/settings/integrations"];
for (const at of ["dev", "prod", "stg", "preview"]) {
  test(`every page of ${at} opens`, async () => {
    for (const path of PAGES) {
      const res = await page.goto(`${env.replace(/dev$/, at)}${path}`, { waitUntil: "load" });
      expect([path, res!.status()]).toEqual([path, 200]);
      await page.locator("main, h1, h2").first().waitFor();
    }
  }, 120_000);
}

// ---- People, on an organization of their own.
const mail = (who: string) => `ui-${who}-${name}@example.com`;
async function newcomer(who: string, full: string) {
  const p = await visitorPage();
  await open(p, "/login");
  const since = new Date();
  await p.getByRole("textbox").first().fill(mail(who));
  await p.getByRole("button", { name: "Continue with Email" }).click();
  await p.goto(await TARGET.magicLink(mail(who), since));
  await p.waitForURL(/confirm-basic-details/);
  await p.locator('[name="name"]').fill(full);
  await p.getByRole("button", { name: "Continue" }).click();
  await p.waitForURL((url) => !url.pathname.includes("confirm-basic-details"));
  return p;
}
let ana: Page;
let bia: Page;
let home: string;

test("a new person signs in with a link, says who they are and opens an organization with a project", async () => {
  ana = await newcomer("ana", "Ana Lima");
  await ana.waitForURL(/\/orgs\/new/);
  await ana.locator('[name="orgName"]').fill(`Team ${name}`);
  await ana.getByRole("button", { name: "Create" }).click();
  await ana.waitForURL(/\/projects\/new/);
  await ana.locator('[name="projectName"]').fill("Shop");
  await ana.getByRole("button", { name: "Create" }).click();
  await ana.waitForURL(/\/projects\/shop-/);
  home = ana.url().match(/\/orgs\/[^/]+/)![0];
}, 60_000);

test("a colleague is invited, comes in and gets another role", async () => {
  await open(ana, `${home}/invite`);
  await ana.locator('[name="emails[0]"]').fill(mail("bia"));
  await ana.getByRole("button", { name: "Send invitations" }).click();
  await ana.waitForURL(/settings\/team/);
  await says(ana, mail("bia"));
  bia = await newcomer("bia", "Bia Reis");
  await bia.waitForURL(/\/invites/);
  await bia.getByRole("button", { name: "Accept" }).click();
  await bia.waitForURL((url) => url.pathname.startsWith(home));
  // A developer changes no setting of the project, on the page or with a personal token.
  const as = new Browser();
  for (const cookie of await bia.context().cookies()) as.cookies.set(cookie.name, cookie.value);
  const token = await cliToken(as);
  const [shop] = await api<{ externalRef: string; slug: string }[]>("GET", "/api/v1/projects", undefined, token);
  const chooseRegion = () => call("PUT", `/api/v1/projects/${shop!.externalRef}/default-region`, token, { region: "nowhere" });
  expect(await chooseRegion()).toMatchObject({ status: 403, body: { error: "Unauthorized. Missing permission: manage:project" } });
  if (TARGET.name !== "official") await setsLimits(`${home}/projects/${shop!.slug}/env`, as);
  await open(ana, `${home}/settings/team`);
  await ana.locator("div", { hasText: "Bia Reis" }).filter({ has: ana.getByRole("combobox") }).last().getByRole("combobox").click();
  await ana.getByRole("option", { name: /^Admin/ }).click();
  await says(ana, /role/i);
  expect(await chooseRegion()).toMatchObject({ status: 400, body: { error: "Region 'nowhere' not found" } });
}, 90_000);

/** An owner sets how many runs an environment executes at once, and a developer only reads it. The original has the page for its cloud alone: a server of one's own answers 500. */
async function setsLimits(environments: string, developer: Browser) {
  const path = `${environments}/dev/concurrency-limits`;
  const production = (p: Page) => p.locator("tbody tr", { hasText: "Production" });
  const limit = production(ana).getByLabel("Concurrency limit");
  await open(ana, path);
  await limit.fill("7");
  await production(ana).getByRole("button", { name: "Save" }).click();
  await says(ana, "Concurrency limit updated");
  await ana.reload();
  await becomes(() => limit.inputValue(), "7");
  const environmentId = await production(ana).locator('[name="environmentId"]').inputValue();
  await open(bia, path);
  await becomes(() => production(bia).locator("td").last().innerText(), "7");
  const refused = await developer.open(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ environmentId, amount: "9" }) });
  expect([refused.status, await refused.text()]).toEqual([422, expect.stringContaining("Only an owner or an admin")]);
}

/** Types the code of an authenticator app in the six boxes of a window. */
async function typeCode(p: Page, secret: string) {
  // A code is good once: the next 30 seconds have another.
  if (secret === lastSecret) await Bun.sleep(30_000 - (Date.now() % 30_000) + 500);
  lastSecret = secret;
  await p.locator('input[autocomplete="one-time-code"], input[name="totpCode"], input[name="mfaCode"]').first().focus();
  await p.keyboard.type(totp(secret), { delay: 30 });
}
let lastSecret: string | undefined;
function totp(secret: string) {
  const bits = [...secret].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const hash = createHmac("sha1", key).update(step).digest();
  return String((hash.readUInt32BE(hash.at(-1)! & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

test("a second factor is set up, an organization requires it, and asks for a code before some actions", async () => {
  await open(ana, "/account/security");
  await ana.getByRole("switch").first().click();
  const secret = (await dialog(ana).innerText()).match(/[A-Z2-7]{32}/)![0];
  await typeCode(ana, secret);
  await dialog(ana).getByRole("button", { name: "Confirm" }).click().catch(() => {});
  await says(ana, /recovery codes/i);
  await open(ana, `${home}/settings/security`);
  await ana.getByRole("switch").first().click();
  await says(ana, "Saved.");
  await bia.goto(`${home}/settings/team`);
  await bia.waitForURL(/\/mfa\/setup/);
  await ana.getByRole("switch").nth(1).click();
  await open(ana, home);
  await ana.waitForURL(/\/env\//);
  const variables = `${new URL(ana.url()).pathname}/environment-variables`;
  await ana.goto(variables);
  await ana.waitForURL(/\/mfa\/verify/);
  await typeCode(ana, secret);
  await ana.getByRole("button", { name: "Verify" }).click().catch(() => {});
  await ana.waitForURL((url) => url.pathname === variables);
  await open(ana, `${home}/settings/security`);
  await ana.getByRole("switch").first().click();
  await says(ana, "Saved.");
}, 120_000);

test("a member leaves", async () => {
  await open(bia, `${home}/settings/team`);
  await bia.getByRole("button", { name: "Leave team" }).click();
  await press(/^Leave/, bia);
  await bia.waitForURL((url) => !url.pathname.startsWith(home));
  expect((await bia.goto(`${home}/settings`))!.status()).toBe(404);
}, 90_000);

test("an organization and a project get a new name, and are deleted", async () => {
  await open(ana, `${home}/settings`);
  await ana.locator('[name="organizationName"]').fill(`Renamed ${name}`);
  await ana.getByRole("button", { name: "Rename organization" }).click();
  await says(ana, /renamed/i);
  await open(ana, home);
  await ana.waitForURL(/\/env\//);
  const project = ana.url().match(/\/orgs\/[^/]+\/projects\/[^/]+/)![0];
  await open(ana, `${project}/env/dev/settings/general`);
  await ana.locator('[name="projectName"]').fill("Store");
  await ana.getByRole("button", { name: "Save" }).click();
  await says(ana, /renamed/i);
  await ana.locator('[name="projectSlug"]').fill(project.split("/").at(-1)!);
  await ana.getByRole("button", { name: "Delete" }).click();
  await ana.waitForURL((url) => !url.pathname.startsWith(project));
  await open(ana, `${home}/settings`);
  await ana.locator('[name="organizationSlug"]').fill(home.split("/").at(-1)!);
  await ana.getByRole("button", { name: "Delete organization" }).click();
  await ana.waitForURL((url) => !url.pathname.startsWith(home));
}, 60_000);

test("a personal token works until it is revoked", async () => {
  await open(ana, "/account/tokens");
  await ana.getByRole("button", { name: /^Create new token/ }).click();
  await dialog(ana).locator('[name="tokenName"]').fill("ui");
  await press("Create token", ana);
  await dialog(ana).getByRole("button", { name: /copy/i }).first().click();
  const token = await ana.evaluate(() => navigator.clipboard.readText());
  const works = async () => (await fetch(`${TARGET.url}/api/v1/projects`, { headers: { authorization: `Bearer ${token}` } })).status;
  expect(await works()).toBe(200);
  await open(ana, "/account/tokens");
  await ana.locator("tbody tr", { hasText: "ui" }).getByRole("button").last().click();
  await press(/^Revoke/, ana);
  await becomes(works, 401);
}, 40_000);

test("the CLI signs in once a person says yes", async () => {
  const codeVerifier = randomBytes(32).toString("base64url");
  const { authorizationCode } = await api<{ authorizationCode: string }>("POST", "/api/v1/authorization-code", { codeChallenge: createHash("sha256").update(codeVerifier).digest("base64url"), codeChallengeMethod: "S256" });
  await open(ana, `/account/authorization-code/${authorizationCode}`);
  await ana.getByRole("button", { name: /^(Approve|Authorize|Log in)/ }).click();
  await ana.getByRole("button", { name: /copy/i }).first().click();
  const approvalCode = await ana.evaluate(() => navigator.clipboard.readText());
  const { token } = await api<{ token: { token: string } | null }>("POST", "/api/v1/token", { authorizationCode, codeVerifier, approvalCode });
  expect(token!.token).toMatch(/^tr_pat_/);
}, 40_000);

test("a person changes their name and signs out", async () => {
  await open(ana, "/account");
  await ana.getByRole("button", { name: "Edit your name" }).click();
  await dialog(ana).locator('[name="name"]').fill("Ana Souza");
  await press("Update", ana);
  await says(ana, "Ana Souza");
  await ana.goto("/logout");
  await ana.goto("/account");
  await ana.waitForURL(/\/login/);
}, 40_000);

/** The runs of a tag, all still waiting for their hour. */
const waiting = async (tag: string, many: number) => await Promise.all(Array.from({ length: many }, async () => (await tasks.trigger("echo", {}, { delay: "1h", tags: [tag] })).id));
const bulkId = () => page.url().match(/bulk-actions\/(bulk_\w+)/)![1]!;
const statuses = async (ids: string[]) => (await Promise.all(ids.map(async (id) => (await runs.retrieve(id)).status))).join();

test("runs chosen by hand are canceled together, and one that had ended is told apart", async () => {
  const ids = await waiting(`hand-${name}`, 2);
  const over = await waiting(`hand-${name}`, 1);
  await runs.cancel(over[0]!);
  // The official's list is a copy that comes a moment later.
  const listed = async () => {
    await open(page, `${env}/runs?tags=hand-${name}`);
    return await page.locator("tbody tr", { hasText: "echo" }).nth(2).waitFor({ timeout: 2_000 }).then(() => true, () => false);
  };
  await becomes(listed, true);
  await page.locator("thead").getByRole("checkbox").first().click();
  await button(page, /^Bulk action/).click();
  await page.locator("#bulk-action-form").waitFor();
  await says(page, "3 individually selected runs");
  await page.getByPlaceholder("A name for this bulk action").fill(`By hand ${name}`);
  await page.locator("#bulk-action-form").getByRole("button", { name: /^Cancel 3 runs/ }).click();
  await press(/^Cancel 3 runs/);
  await page.waitForURL(/\/bulk-actions\/bulk_/);
  await says(page, `By hand ${name}`);
  await becomes(() => statuses(ids), "CANCELED,CANCELED");
  await page.getByText("Not canceled", { exact: false }).first().click();
  await says(page, "Already finished");
  await open(page, `${env}/bulk-actions?types=CANCEL&statuses=COMPLETED`);
  await page.locator("tbody tr", { hasText: `By hand ${name}` }).first().waitFor();
}, 60_000);

test("every run the filters find runs again, and the new ones are canceled from the page of the action", async () => {
  await waiting(`filter-${name}`, 3);
  await open(page, `${env}/runs?tags=filter-${name}&bulkInspector=show&mode=filter&action=replay`);
  await says(page, /All ~?3 runs matching your filters/);
  await page.locator("#bulk-action-form").getByRole("button", { name: /^Replay ~?3 runs/ }).click();
  await press(/^Replay/);
  await page.waitForURL(/\/bulk-actions\/bulk_/);
  const id = bulkId();
  await says(page, "3 replayed successfully");
  const made = page.locator("tbody tr", { hasText: "echo" });
  await becomes(async () => String(await made.count()), "3");
  // The list of runs finds them by the action, and an action may start from there.
  await open(page, `${env}/runs?bulkId=${id}&bulkInspector=show&mode=filter&action=cancel`);
  await says(page, /All ~?3 runs matching your filters/);
  await page.locator("#bulk-action-form").getByRole("button", { name: /^Cancel ~?3 runs/ }).click();
  await press(/^Cancel/);
  await page.waitForURL((url) => /bulk_/.test(url.pathname) && !url.pathname.includes(id));
  await says(page, "3 canceled");
  await page.reload();
  await says(page, "3 canceled");
}, 60_000);

test("a prompt is overridden, goes back to the code and to an older version", async () => {
  const [d, slug] = [await deployer({ projectRef, pat }), `prompt-${name}`];
  for (const content of ["Hi {{name}}", "Hello {{name}}"]) await d.deploy([{ id: "greet" }], {}, {}, { prompts: [{ id: slug, filePath: "src/p.ts", exportName: "greeting", model: "gpt-4o", content }] });
  const said = async () => (await d.call("POST", `/api/v1/prompts/${slug}`, { variables: { name: "Ana" } }, d.secretKey)).body.data.text;
  const pick = (version: string) => page.locator("button, [role=radio], li, div").filter({ hasText: new RegExp(`^${version}(current|override|code|dashboard)`) }).last().click();
  const write = async (text: string, save: string) => {
    await dialog().locator(".cm-content").click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(text);
    await press(save);
  };
  await open(page, `${env.replace(/dev$/, "prod")}/prompts`);
  await page.getByText(slug).first().click();
  await button(page, "Create override").click();
  await write("Yo {{name}}", "Create override");
  await says(page, "Override v3 is active");
  expect(await said()).toBe("Yo Ana");
  await button(page, "Edit").click();
  await write("Hey {{name}}", "Save override");
  await becomes(said, "Hey Ana");
  await button(page, "Remove").click();
  await page.waitForURL(/version=2/);
  await becomes(said, "Hello Ana");
  await button(page, /^Versions/).filter({ hasText: "V" }).last().click();
  await pick("v3");
  await button(page, "Reactivate as override").click();
  await becomes(said, "Hey Ana");
  await button(page, "Remove").click();
  await becomes(said, "Hello Ana");
  await pick("v1");
  await button(page, "Promote to current").click();
  await becomes(said, "Hi Ana");
}, 60_000);

test("the calls made with a prompt are listed, and the metrics of a model drawn", async () => {
  await open(page, `${env}/prompts/greeting?versions=1`);
  const calls = page.locator("tbody tr", { hasText: "ai.streamText.doStream" });
  await calls.first().waitFor();
  expect(await calls.count()).toBeGreaterThanOrEqual(3);
  await calls.filter({ hasText: "claude-sonnet-4-5" }).first().click();
  await says(page, "Hello, Ana!");
  await says(page, "$0.0033");
  await open(page, `${env}/models`);
  await says(page, "Cost over time");
  await page.locator("tbody tr", { hasText: "gpt-4o" }).first().waitFor();
  await page.locator(".recharts-surface").first().waitFor();
  await button(page, "Model library").click();
  await page.getByText("claude-sonnet-4-6").first().click();
  await says(page, "Max output tokens");
  await page.getByPlaceholder("Search models…").fill("gpt-4o");
  await page.locator("tbody").getByRole("checkbox").first().click();
  await page.locator("tbody").getByRole("checkbox").nth(1).click();
  await button(page, /^Compare/).first().click();
  await dialog().getByText("Structured Output").waitFor();
}, 40_000);

test("a question is asked, told wrong, and kept in the history", async () => {
  const ask = async (text: string) => {
    await page.locator(".cm-content").first().click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(text);
    await button(page, /^Query/).last().click();
  };
  await open(page, `${env}/query`);
  await ask("SELECT task_identifier, count() AS how_many FROM runs GROUP BY task_identifier");
  await page.getByText("asks-model").first().waitFor();
  await says(page, /\d Results?/);
  await ask("SELECT nothing_like_it FROM runs");
  await says(page, /nothing_like_it/);
  await page.getByText(/Query Error|Unknown|not found|does not exist/i).first().waitFor();
  await open(page, `${env}/query`);
  await button(page, "History").click();
  await page.locator("[data-radix-popper-content-wrapper]").getByText(/how_many/).first().click();
  await becomes(async () => /how_many/.test(await page.locator(".cm-content").first().innerText()), true);
}, 60_000);

test("a dashboard is made, its charts are added, changed and removed, and it goes away", async () => {
  const board = `Board ${name}`;
  // The side menu lets its dashboards be moved too.
  const CHART = ".react-grid-item:not(:has([class*='group/menuitem'])):not(.react-grid-placeholder)";
  const chart = (title: string) => page.locator(CHART).filter({ has: page.getByText(title, { exact: true }) });
  const choose = async (title: string, item: string) => {
    await chart(title).hover();
    await chart(title).locator("button[aria-haspopup=dialog]").first().click();
    await page.locator("[data-radix-popper-content-wrapper]").getByRole("button", { name: item, exact: true }).click();
  };
  const count = () => page.locator(CHART).count();
  await open(page, `${env}/dashboards`);
  await page.getByText("Create your own dashboard").click();
  await dialog().getByRole("textbox").fill(board);
  await press(/Create/);
  await page.waitForURL(/dashboards\/custom\//);
  const [where] = [page.url()];

  await button(page, "Add chart").first().click();
  await dialog().getByRole("button", { name: /^Query/ }).last().click();
  await press("Add to dashboard");
  await chart("Run counts grouped by status").waitFor();
  await choose("Run counts grouped by status", "Rename");
  await dialog().getByRole("textbox").fill("Newest runs");
  await press(/Rename|Save/);
  await chart("Newest runs").waitFor();
  await choose("Newest runs", "Duplicate chart");
  await chart("Newest runs (Copy)").waitFor();
  await button(page, "Add title").click();
  await dialog().getByRole("textbox").fill("A section");
  await press(/Add/);
  await chart("A section").waitFor();
  await becomes(async () => (await open(page, where), await chart("A section").waitFor(), await count()), 3);
  await choose("Newest runs (Copy)", "Delete chart");
  await chart("Newest runs (Copy)").waitFor({ state: "detached" });

  // Its question changes too, and the page shows the answer to the new one.
  await choose("Newest runs", "Edit chart");
  await dialog().locator(".cm-content").first().click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("SELECT task_identifier, count() AS how_many FROM runs GROUP BY task_identifier");
  await dialog().getByRole("button", { name: /^Query/ }).last().click();
  await dialog().getByText("asks-model").first().waitFor();
  await press(/Save|Update/);
  await dialog().waitFor({ state: "detached" });
  // It takes the title of the new question, which has none here.
  await chart("Run counts grouped by status").getByText("asks-model").first().waitFor();

  const settings = async (item: string) => {
    await button(page, "Add title").locator("xpath=following::button[@aria-haspopup='dialog'][1]").click();
    await button(page, item).click();
  };
  await open(page, where);
  await settings("Rename dashboard");
  await dialog().getByRole("textbox").fill(`${board} two`);
  await press("Save");
  await dialog().getByRole("textbox").waitFor({ state: "detached" });
  // Its name in the side menu is read again with the page.
  await open(page, where);
  await page.locator("a", { hasText: `${board} two` }).waitFor();
  await chart("Run counts grouped by status").waitFor();
  expect(await count()).toBe(2);
  await settings("Delete dashboard");
  await press("Delete");
  await page.waitForURL(/dashboards\/overview/);
  await says(page, `Deleted "${board} two" dashboard`);
  expect(await page.locator("a", { hasText: board }).count()).toBe(0);
}, 60_000);

test("no page broke on the way", () => expect(troubles).toEqual([]));
