// From which version on sessions move to the current one, as a person says it on the screens.
//   TARGET=blok bun account.ts && TARGET=blok bun test dashboard-session-upgrades.test.ts
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Page } from "playwright-core";
import { deployer } from "./deployer.ts";
import { closeBrowser, open, owner, says, troubles, visitorPage } from "./page.ts";
import { api } from "./person.ts";
import { must } from "./worker.ts";

const THRESHOLD = "/api/v1/deployments/skew-protection-threshold";
const agent = (id: string, more: object) => ({ id, triggerSource: "agent", agentConfig: { type: "ai-sdk-chat", ...more } });
const code = [agent("by-hand", { turnHandover: true }), agent("chat", { versionSkew: "follow", turnHandover: true }), agent("old-sdk", {}), { id: "plain" }];

let page: Page;
let project: string;
let d: Awaited<ReturnType<typeof deployer>>;
const versions: string[] = [];

beforeAll(async () => {
  d = await deployer();
  for (let i = 0; i < 3; i += 1) versions.push((await d.deploy(code)).version);
  page = await visitorPage((await owner()).cookies);
  const all = await api<{ externalRef: string; slug: string; organization: { slug: string } }[]>("GET", "/api/v1/projects", undefined, d.pat);
  const mine = all.find((p) => p.externalRef === d.projectRef)!;
  project = `/orgs/${mine.organization.slug}/projects/${mine.slug}`;
}, 60_000);
afterAll(closeBrowser);

const dialog = () => page.getByRole("dialog").last();
/** The cells of the table, but its menus. */
const rows = async () => (await page.locator("tbody tr").allInnerTexts()).map((text) => text.split(/\s*[\t\n]\s*/).filter(Boolean));
const thresholds = async () => {
  const { threshold, tasks } = await must(d.call("GET", THRESHOLD));
  return [threshold?.version ?? null, Object.fromEntries(Object.entries<{ version: string }>(tasks).map(([task, { version }]) => [task, version]))];
};
/** Sets the threshold the dialog is open for. */
async function raise(version: string, button: string) {
  await dialog().getByRole("combobox").click();
  await page.getByRole("option", { name: version }).click();
  await dialog().getByRole("button", { name: button }).click();
  await dialog().waitFor({ state: "detached" });
}
const menu = async (task: string, item: string) => {
  await page.locator("tbody tr", { hasText: task }).getByRole("button").last().click();
  await page.locator("[data-radix-popper-content-wrapper]").getByText(item).click();
};

test("the page lists the agents, and what the code of each says", async () => {
  await open(page, `${project}/env/prod/session-upgrades`);
  await says(page, "No environment threshold");
  expect(await rows()).toEqual([["by-hand", "Custom agent", "–", "–"], ["chat", "follow", "–", "–"], ["old-sdk", "Not reported by this version's SDK", "–", "–"]]);
}, 40_000);

test("a threshold is set for every agent and for one, and the higher counts", async () => {
  await page.getByRole("button", { name: "Upgrade sessions" }).click();
  await says(page, "Sessions of every agent on versions before this move to the current");
  await raise(versions[1]!, "Upgrade sessions");
  await says(page, `Set ${versions[1]} as the skew protection threshold. Older sessions move`);
  await says(page, `Before ${versions[1]}`);

  await menu("chat", "Upgrade sessions…");
  await says(page, 'versionSkew: "follow"');
  await raise(versions[2]!, "Raise threshold");
  await says(page, `Set ${versions[2]} as the skew protection threshold for chat.`);
  // Said by a key, and lower than the environment's.
  await must(d.call("PUT", THRESHOLD, { version: versions[0], task: "old-sdk" }, d.secretKey));
  await must(d.call("PUT", THRESHOLD, { version: versions[0], task: "plain" }));
  expect(await thresholds()).toEqual([versions[1], { chat: versions[2], "old-sdk": versions[0], plain: versions[0] }]);

  await page.reload();
  await says(page, `Its own, before ${versions[0]}, is lower`);
  const lower = `Its own, before ${versions[0]}, is lower`;
  expect(await rows()).toEqual([
    ["by-hand", "Custom agent", `Before ${versions[1]}`, "Environment"],
    ["chat", "follow", `Before ${versions[2]}`, "Agent"],
    ["old-sdk", "Not reported by this version's SDK", `Before ${versions[1]}`, lower, "Environment"],
    ["plain", "Not an agent in the current version", `Before ${versions[1]}`, lower, "Environment"],
  ]);
}, 60_000);

test("thresholds are cleared, by a person and by going back a version", async () => {
  await menu("old-sdk", "Clear threshold");
  await says(page, `Cleared the skew protection threshold for old-sdk (${versions[0]}).`);
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await says(page, `Cleared the skew protection threshold (${versions[1]}).`);
  await must(d.promote(versions[1]!, "?allowRollbacks=true"));
  expect(await thresholds()).toEqual([null, { plain: versions[0] }]);
}, 60_000);

test("the history says who changed what", async () => {
  await open(page, `${project}/env/prod/session-upgrades?tab=history`);
  await says(page, "Set to");
  const key = (credential: string) => `Secret key ...${credential.slice(-4)}`;
  const [first, second, third] = versions;
  const listed = (await rows()).map((cells) => cells.slice(0, 3));
  const me = listed.at(-1)![2]!;
  expect(me).toMatch(/^(?!Through).+, from the dashboard$/);
  expect(listed).toEqual([
    [`Cleared ${third} by rollback to ${second}`, "chat", expect.stringMatching(/^(?!On ).+, on rollback$/)],
    [`Cleared ${second}`, "Every agent", me],
    [`Cleared ${first}`, "old-sdk", me],
    [`Set to ${first}`, "plain", expect.stringMatching(/^(?!Through).+, through the API$/)],
    [`Set to ${first}`, "old-sdk", `${key(d.secretKey)}, through the API`],
    [`Set to ${third}`, "chat", me],
    [`Set to ${second}`, "Every agent", me],
  ]);
}, 40_000);

test("development has no thresholds: its deployments are shown", async () => {
  await page.goto(`${project}/env/dev/session-upgrades`);
  await page.waitForURL(/\/env\/dev\/deployments$/);
}, 40_000);

test("the pages had no trouble", () => expect(troubles).toEqual([]));
