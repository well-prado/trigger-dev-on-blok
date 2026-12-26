// The alerts on numbers, states and queries, as a person makes and changes them on the screens.
//   TARGET=blok bun account.ts && TARGET=blok bun test dashboard-alerts.test.ts
// Our server needs ANALYTICS_STORE=clickhouse; the official one ALERTS_ENABLED=1.
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Page } from "playwright-core";
import { startAssistant } from "./assistant.ts";
import { becomes, closeBrowser, open, owner, says, troubles, visitorPage } from "./page.ts";
import { api } from "./person.ts";
import { account } from "./target.ts";
import { call, must } from "./worker.ts";

const { org, projectRef, pat } = account();
const word = crypto.randomUUID().slice(0, 6);
// Names the questions people ask.
const model = startAssistant();
let page: Page;
let env: string;

beforeAll(async () => {
  page = await visitorPage((await owner()).cookies);
  const all = await api<{ externalRef: string; slug: string }[]>("GET", "/api/v1/projects", undefined, pat);
  env = `/orgs/${org}/projects/${all.find((p) => p.externalRef === projectRef)!.slug}/env/dev`;
}, 60_000);
afterAll(async () => {
  model.stop();
  await closeBrowser();
});

const alertOf = async (id: string) => (await must(call("GET", `/api/v1/projects/${projectRef}/monitoring-alerts/${id}?environment=dev`, pat))).alert;
const row = (name: string) => page.locator("tr", { hasText: name });
const popup = () => page.locator("[data-radix-popper-content-wrapper]");
const button = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" }).last();
/** Answers the question that still says "Select…". */
const answer = async (option: string | RegExp) => {
  await page.getByRole("combobox").filter({ hasText: "Select…" }).or(page.locator("button", { hasText: "Select…" })).last().click();
  await page.getByRole("option", { name: option }).first().click();
};
const menu = async (name: string, item: string) => {
  await row(name).getByRole("button").last().click();
  await popup().getByText(item, { exact: true }).click();
};
const shownAlert = async () => {
  await page.waitForURL(/\/alerts\/alert_\w+$/);
  return page.url().split("/").at(-1)!;
};
const made: Record<string, string> = {};
const channel = "Webhook to example.com";
/** Makes an alert on the number of runs, up to its page. */
async function makeAlert(limit: string, name: string) {
  await open(page, `${env}/alerts?create=1`);
  for (const option of ["Runs", "Run volume changing", limit, "No expiry"]) await answer(option);
  await page.getByText(channel, { exact: true }).last().click();
  await button("Done").click();
  await page.getByText("Name your alert").waitFor();
  await page.locator("input[type=text]:visible").last().fill(name);
  await button("Continue").click();
  await says(page, `Run volume > ${limit} for 10m`);
  await button("Create alert").click();
  return (made[name] = await shownAlert());
}

test("a channel is refused a private address, made, turned off and on", async () => {
  await open(page, `${env}/alerts/channels`);
  // An account without channels gets the form at once.
  const kind = page.getByRole("button", { name: "Webhook", exact: true }).or(page.getByRole("radio", { name: "Webhook", exact: true }));
  await button("Add channel").or(kind).first().waitFor();
  if (await button("Add channel").isVisible()) await button("Add channel").click();
  await page.getByText("Webhook", { exact: true }).last().click();
  const address = page.getByRole("dialog").locator("input:visible").last();
  await address.fill("http://127.0.0.1/hook");
  await button("Save").click();
  await says(page, /points at a private/);
  await address.fill(`https://example.com/${word}`);
  await button("Save").click();
  await says(page, `https://example.com/${word}`);
  const change = async (item: string) => {
    // The menu stays open after a change.
    if (!(await popup().count())) await page.getByRole("dialog").locator("button[aria-haspopup=dialog]").nth(1).click();
    await popup().getByText(item, { exact: true }).click();
  };
  await change("Disable");
  await says(page, `Disabled ${channel} channel`);
  await change("Enable");
  await says(page, `Enabled ${channel} channel`);
}, 60_000);

test("an alert is made from the questions of the panel", async () => {
  const [request, id] = await Promise.all([page.waitForRequest((r) => r.url().endsWith("/resources/alerts/create")), makeAlert("50", `Many ${word}`)]);
  await says(page, "> 50 over 10m");
  expect(await alertOf(id)).toMatchObject({ name: `Many ${word}`, capabilityKey: "runs.volume", condition: { kind: "threshold", operator: ">", value: 50, windowSec: 600 }, lifecycle: "active" });
  // The same with a channel nobody has.
  const asked = request.postDataJSON();
  const refused = await page.evaluate(async (body) => {
    const answer = await fetch("/resources/alerts/create", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return [answer.status, await answer.json()];
  }, { ...asked, form: { ...asked.form, notifierChannelIds: ["nobody"] } });
  expect(refused).toEqual([400, { error: "One or more selected notifiers were not found" }]);
}, 60_000);

test("an alert is given another name, stopped and started again", async () => {
  const id = made[`Many ${word}`]!;
  await open(page, `${env}/alerts/${id}?edit=1`);
  await page.locator('input[name="name"]').fill(`More ${word}`);
  await button("Save changes").click();
  await shownAlert();
  await becomes(async () => (await alertOf(id)).name, `More ${word}`);
  await open(page, `${env}/alerts`);
  await menu(`More ${word}`, "Mark as Inactive");
  await says(page, "Alert stopped");
  await becomes(async () => (await alertOf(id)).lifecycle, "stopped");
  // It starts again from its form, where a person sees what it does first.
  await menu(`More ${word}`, "Activate");
  await page.waitForURL(/activate=|edit=/);
  await button(/^(Activate|Save)/).click();
  await becomes(async () => (await alertOf(id)).lifecycle, "active");
}, 60_000);

test("two alerts are put in a group, and it is taken apart", async () => {
  const second = await makeAlert("100", `Most ${word}`);
  await open(page, `${env}/alerts`);
  await row(`More ${word}`).getByRole("checkbox").click();
  await row(`Most ${word}`).getByRole("checkbox").click();
  await button("Group 2 alerts").click();
  await page.getByRole("dialog").getByText(channel, { exact: true }).last().click();
  await answer("No expiry");
  await page.getByRole("dialog").locator("input:not([type=checkbox]):visible").last().fill(`Pair ${word}`);
  await button("Create group").click();
  const group = await shownAlert();
  expect((await alertOf(group)).condition).toMatchObject({ kind: "state", stateKey: "group", compositeMode: "any" });
  // Its alerts are inside it now.
  await open(page, `${env}/alerts`);
  await row(`Pair ${word}`).waitFor();
  expect(await row(`Most ${word}`).count()).toBe(0);
  await menu(`Pair ${word}`, "Ungroup");
  await page.getByRole("dialog").getByRole("button", { name: "Ungroup" }).click();
  await row(`Most ${word}`).waitFor();
  expect((await alertOf(second)).lifecycle).toBe("active");
}, 60_000);

test("a question is watched: what it finds now, and the alert it becomes", async () => {
  await open(page, `${env}/query`);
  await page.locator(".cm-content").first().click();
  await page.keyboard.press("Control+A");
  await page.keyboard.insertText("SELECT count() AS n FROM runs");
  await button(/^Query/).click();
  await page.getByTestId("watch-query").click();
  await page.waitForURL(/source=query/);
  await page.getByPlaceholder("1000").fill("999999");
  await answer("No expiry");
  await page.getByText(channel, { exact: true }).last().click();
  await page.getByText("Name your alert").locator("xpath=following::input[1]").fill(`Asked ${word}`);
  await button("Preview").click();
  await says(page, /Current value: \d+/);
  await button("Create alert").click();
  expect(await alertOf(await shownAlert())).toMatchObject({ name: `Asked ${word}`, capabilityKey: "custom.query" });
}, 60_000);

test("what a channel told by itself becomes an alert, or is deleted", async () => {
  await must(call("POST", `/api/v1/projects/${projectRef}/alertChannels`, pat, {
    name: `Old ${word}`, alertTypes: ["run_failure", "deployment_failure"], channel: "webhook", channelData: { url: "https://example.com/old" }, environmentTypes: ["PRODUCTION"],
  }));
  await open(page, `${env}/alerts/legacy`);
  const old = (what: string) => row(`Old ${word}`).filter({ hasText: what });
  await old("Task run failure").getByRole("button", { name: "Replace with new Alert" }).click();
  await answer("No expiry");
  await button("Done").click();
  await button("Create alert").click();
  await old("Task run failure").waitFor({ state: "detached" });
  await old("Deployment failure").getByRole("button").last().click();
  await popup().getByText(/Delete/).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await says(page, "Legacy alert deleted");
  const { alerts } = await must(call("GET", `/api/v1/projects/${projectRef}/monitoring-alerts?environment=prod`, pat));
  expect(alerts.filter((a: { capabilityKey: string }) => a.capabilityKey === "runs.failed").length).toBeGreaterThan(0);
}, 60_000);

test("the pages had no trouble", () => expect(troubles).toEqual([]));
