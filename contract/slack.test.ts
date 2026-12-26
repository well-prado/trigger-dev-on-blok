// Slack: an organization connects its workspace, and alerts go to the channels picked in the dashboard. See slack.ts for what it needs.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { closeBrowser, open, says, visitorPage } from "./page.ts";
import { deployer } from "./deployer.ts";
import { api, visitor, type Browser } from "./person.ts";
import { fakeSlack } from "./slack.ts";
import { supervisor } from "./supervisor.ts";
import { TARGET } from "./target.ts";
import { until } from "./worker.ts";

const slack = fakeSlack();
const name = crypto.randomUUID().slice(0, 8);
let browser: Browser;
let d: Awaited<ReturnType<typeof deployer>>;
let env: string;
let projectName: string;

/** Where a page sends the browser; a path when it is of the server itself. */
async function sent(path: string, from: Browser = browser) {
  const res = await from.open(path);
  return { status: res.status, to: (res.headers.get("location") ?? "").replace(new RegExp(`^${new URL(TARGET.url).origin}`), "") };
}
/** Follows the server's own redirects to connect-to-slack, until another page. */
async function arrives(path: string) {
  let { to } = await sent(path);
  while (to.includes("/connect-to-slack")) ({ to } = await sent(to));
  return to;
}
const asked = async (path: string) => new URL((await sent(path)).to);
const back = (query: Record<string, string>) => `/integrations/slack/callback?${new URLSearchParams(query)}`;

async function pick(channel: string, alertTypes: string, environmentTypes = "PRODUCTION") {
  const res = await browser.open(`${env}/alerts/new`, { method: "POST", body: new URLSearchParams({ type: "SLACK", channelValue: `${channel}/${channel.toLowerCase()}`, alertTypes, environmentTypes }) });
  expect(res.status).toBeWithin(302, 304);
  expect(res.headers.get("location")).toEndWith(`${env}/alerts`);
}
async function fail(task: string, message: string) {
  const id = await d.trigger(task);
  const { snapshot } = await supervisor.begin(id);
  await supervisor.end(id, snapshot, { ok: false, error: { type: "BUILT_IN_ERROR", name: "Error", message, stackTrace: `Error: ${message}\n    at run (src/tasks.ts:3:9)` } });
  return id;
}

beforeAll(async () => {
  const me = await visitor(`slack-${name}@example.com`);
  browser = me.browser;
  const org = await api<{ slug: string }>("POST", "/api/v1/orgs", { title: `Slack ${name}` }, me.pat);
  projectName = `Shop ${name}`;
  const project = await api<{ externalRef: string; slug: string }>("POST", `/api/v1/orgs/${org.slug}/projects`, { name: projectName }, me.pat);
  env = `/orgs/${org.slug}/projects/${project.slug}/env/prod`;
  d = await deployer({ projectRef: project.externalRef, pat: me.pat });
  await d.deploy([{ id: "pay", retry: { maxAttempts: 1 } }]);
}, 60_000);
afterAll(() => Promise.all([slack.stop(), closeBrowser()]));

test("a person is sent to Slack, and only their own browser comes back, once", async () => {
  const to = await asked(`${env}/alerts/new/connect-to-slack`);
  const { state, ...query } = Object.fromEntries(to.searchParams);
  expect(to.pathname).toBe("/oauth/v2/authorize");
  expect(state).toMatch(/^[\w-]{43}$/);
  const redirect = new URL("/integrations/slack/callback", query.redirect_uri).href;
  expect(query).toEqual({ client_id: "contract", scope: "channels:read,groups:read,im:read,mpim:read,chat:write,chat:write.public", user_scope: "channels:read,groups:read,im:read,mpim:read,chat:write", redirect_uri: redirect });

  const other = await visitor(`other-${name}@example.com`);
  expect((await sent(back({ code: "good", state: state! }), other.browser)).status).toBe(400);
  const wrongs: Record<string, string>[] = [{ code: "good", state: "x" }, { code: "good" }, { state: state! }, { error: "access_denied", state: state! }];
  for (const wrong of wrongs) expect((await sent(back(wrong))).status).toBe(400);
  expect((await other.browser.open(`${env}/alerts/new/connect-to-slack`)).status).toBe(404);
  expect(slack.codes).toEqual([]);

  expect(await arrives(back({ code: "good", state: state! }))).toBe(`${env}/alerts/new?option=slack`);
  expect(slack.codes).toEqual([{ code: "good", redirect, app: "contract:contract-secret" }]);
  expect((await sent(back({ code: "good", state: state! }))).status).toBe(400);
});

test("once connected, a person goes back at once, to a page of the server", async () => {
  const page = `${env}/alerts/new/connect-to-slack`;
  expect(await arrives(page)).toBe(`${env}/alerts/new?option=slack`);
  expect(await arrives(`${env}/errors/connect-to-slack`)).toBe(`${env}/errors?alerts`);
  expect(await arrives(`${page}?returnTo=${encodeURIComponent("/account?a=b")}`)).toBe("/account?a=b");
  for (const elsewhere of ["//example.com", "https://example.com", "/\\example.com"]) expect(await arrives(`${page}?returnTo=${encodeURIComponent(elsewhere)}`)).toBe(`${env}/alerts/new?option=slack`);
  expect((await asked(`${page}?reinstall=true`)).pathname).toBe("/oauth/v2/authorize");
});

const DATE = expect.stringMatching(/^<!date\^\d{10}\^\{date_short_pretty\} \{time_secs\}\|[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d\d:\d\d\s[AP]M UTC>$/);
const section = (text: string) => ({ type: "section", text: { type: "mrkdwn", text } });
const button = (text: string, path: string) => ({ type: "actions", elements: [{ type: "button", text: { type: "plain_text", text }, url: expect.stringMatching(new RegExp(`^https?://[^/]+/projects/v3/${d.projectRef}/${path}$`)) }] });
/** The quote of a message, line by line, as its last one is a time. */
function lines({ type, elements }: any) {
  expect([type, elements.length, elements[0].type]).toEqual(["context", 1, "mrkdwn"]);
  return elements[0].text.split("\n").map((line: string) => line.replace(/^> /, ""));
}

test("a run that fails and a deployment that ends are told", async () => {
  await Promise.all([pick("CRUNS", "TASK_RUN"), pick("CSTAGING", "TASK_RUN", "STAGING"), pick("CWELL", "DEPLOYMENT_SUCCESS"), pick("CBAD", "DEPLOYMENT_FAILURE")]);
  const id = await fail("pay", "Order <7> & more");
  const [run] = await until(async () => slack.to("CRUNS"), ({ length }) => length > 0);
  const { version } = await d.run(id);
  const { blocks, ...told } = run!;
  expect(told).toEqual({ channel: "CRUNS", text: `Run ${id} failed for pay [${version}.Prod]`, unfurl_links: false, unfurl_media: false });
  const quote = blocks.splice(2, 1)[0];
  expect(blocks).toEqual([section(":rotating_light: Error in *pay*"), section("```Error: Order <7> & more\n    at run (src/tasks.ts:3:9)```"), button("Investigate", `runs/${id}`)]);
  expect(lines(quote)).toEqual([`*pay* | ${version}.Prod`, `${id} | ${projectName}`, DATE]);

  const gitMeta = { commitSha: "4eedc0e9339cd909d15328d30853be54479fbbf9", commitRef: "main", commitMessage: "Hi", commitAuthorName: "Ana", remoteUrl: "git@github.com:acme/app.git", dirty: false, provider: "github" };
  const well = await d.deploy([{ id: "pay", retry: { maxAttempts: 1 } }]);
  const [good] = await until(async () => slack.to("CWELL"), ({ length }) => length > 0);
  expect(good).toMatchObject({ text: `Deployment ${well.version} [prod] succeeded`, blocks: [section(`:rocket: Deployed *${well.version}.prod* successfully`), {}, button("View Deployment", `deployments/${well.shortCode}`)] });
  expect(lines(good!.blocks[1])).toEqual([`${well.shortCode} | ${well.version}.prod | ${projectName} `, DATE]);

  const bad = (await d.initialize({ gitMeta })).body;
  await d.call("POST", `/api/v1/deployments/${bad.id}/fail`, { error: { name: "BuildError", message: "no", stack: "x".repeat(4_000) } });
  const [worse] = await until(async () => slack.to("CBAD"), ({ length }) => length > 0);
  const headline = `:rotating_light: Deployment failed *${bad.version}.prod*`;
  expect(worse).toMatchObject({ text: headline, blocks: [section(headline), {}, {}, button("View Deployment", `deployments/${bad.shortCode}`)] });
  const suffix = "\n\ntruncated - check dashboard for complete error message";
  expect(worse!.blocks[1]).toEqual(section(`\`\`\`${"x".repeat(2990 - suffix.length)}${suffix}\`\`\``));
  expect(lines(worse!.blocks[2])).toEqual(["By *Ana* on <https://github.com/acme/app/tree/main|`main`>", `${bad.shortCode} | ${bad.version}.prod | ${projectName} `, `via GitHub | <https://github.com/acme/app/commit/${gitMeta.commitSha}|4eedc0e> `, DATE]);
  expect(slack.to("CSTAGING")).toEqual([]);
}, 60_000);

test("a message Slack cannot take now is sent again, and one it never will is not", async () => {
  await Promise.all([pick("CTIRED", "TASK_RUN"), pick("CBLOCKS", "TASK_RUN")]);
  await fail("pay", "boom");
  await until(async () => slack.to("CTIRED").length, (count) => count === 3, 40_000);
  await Bun.sleep(3_000);
  expect([slack.to("CTIRED").length, slack.to("CBLOCKS").length]).toEqual([3, 1]);
}, 60_000);

test("a channel is chosen on the page, and the page of the workspace lists it and disconnects", async () => {
  const page = await visitorPage(browser.cookies);
  await open(page, `${env}/alerts/new?option=slack`);
  const window = page.getByRole("dialog");
  await window.getByRole("combobox").first().click();
  await page.getByRole("option", { name: /sales/ }).click();
  await window.getByRole("button", { name: /^Save/ }).click();
  await page.locator("tbody tr", { hasText: "sales" }).waitFor();

  const settings = `${env.split("/projects/")[0]}/settings/integrations/slack`;
  await open(page, settings);
  await says(page, "Acme");
  await says(page, "1 connected alert channel");
  await page.getByRole("button", { name: /^Remove integration/ }).click();
  await window.getByRole("button", { name: /^Remove integration/ }).click();
  await says(page, "No Slack integration found");
  // Alerts have nowhere to go now, and a new one asks for a workspace again.
  expect((await asked(`${env}/alerts/new/connect-to-slack`)).pathname).toBe("/oauth/v2/authorize");
}, 60_000);
