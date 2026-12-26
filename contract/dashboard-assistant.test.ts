// What a language model writes for a person: queries and their names, filters of runs, schedules and payloads.
//   TARGET=blok bun account.ts && TARGET=blok bun test dashboard-assistant.test.ts
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Page } from "playwright-core";
import { startAssistant } from "./assistant.ts";
import { closeBrowser, open, owner, says, troubles, visitorPage } from "./page.ts";
import { api } from "./person.ts";
import { account } from "./target.ts";
import { startWorker } from "./worker.ts";

const model = startAssistant();
let page: Page;
let env: string;

beforeAll(async () => {
  const w = await startWorker([{ id: "mail" }, { id: "nightly", triggerSource: "schedule" }]);
  await w.trigger("mail");
  const all = await api<{ externalRef: string; slug: string; organization: { slug: string } }[]>("GET", "/api/v1/projects", undefined, account().pat);
  const project = all.find((p) => p.externalRef === w.projectRef)!;
  env = `/orgs/${project.organization.slug}/projects/${project.slug}/env/dev`;
  page = await visitorPage((await owner()).cookies);
}, 60_000);
afterAll(async () => {
  model.stop();
  await closeBrowser();
});

const code = () => page.locator(".cm-content").first();
const holds = (text: string) => code().filter({ hasText: text }).waitFor();
const ask = async (text: string, button: string | RegExp) => {
  await page.locator("textarea[name=prompt]").fill(text);
  await page.getByRole("button", { name: button }).click();
};

test("a question is written from words, with its time, and gets a name", async () => {
  await open(page, `${env}/query`);
  await page.getByText("AI", { exact: true }).last().click();
  await ask("how many runs of each status since yesterday", "New query");
  await holds("GROUP BY status");
  await says(page, "Counts runs by status.");
  await says(page, /1 day/);
  await page.getByRole("button", { name: /^Query/ }).first().click();
  await says(page, "Run counts grouped by status");
  await ask("what is the weather", "New query");
  await says(page, "I cannot tell the weather.");
  // It knows the tables, and the query that is there.
  expect(model.heard[0]!.system).toContain("## Table: runs");
}, 60_000);

test("runs are filtered by what a person says", async () => {
  await open(page, `${env}/runs`);
  const box = page.getByPlaceholder("Describe your filters…");
  await box.fill("failed runs of the mail task");
  await box.press("Enter");
  await page.waitForURL(/statuses=COMPLETED_WITH_ERRORS/);
  expect(new URL(page.url()).searchParams.get("tasks")).toBe("mail");
  await box.fill("the blue ones");
  await box.press("Enter");
  await says(page, "Try naming a status");
}, 60_000);

test("a schedule is written from words", async () => {
  await open(page, `${env}/schedules/new`);
  await page.getByPlaceholder(/last Friday of the month/).fill("the last Friday of the month at 6am");
  await page.getByRole("button", { name: "Generate", exact: true }).click();
  await page.locator("input[name=cron]").and(page.locator('[value="0 6 * * 5L"]')).waitFor();
  await page.getByPlaceholder(/last Friday of the month/).fill("whenever");
  await page.getByRole("button", { name: "Generate", exact: true }).click();
  await says(page, "That is not a schedule");
}, 60_000);

test("a payload is written to try a task with", async () => {
  await open(page, `${env}/test/tasks/mail`);
  await page.getByText("AI", { exact: true }).last().click();
  await ask("a new customer", "Generate payload");
  await holds('"to": "ada@example.com"');
  await ask("a large customer", "Generate payload");
  await holds('"tries": 9');
  await ask("break", "Generate payload");
  // The official says only that nothing came.
  await says(page, /prompt is refused|No output generated/);
}, 60_000);

// But for the model that was made to break.
test("nothing went wrong on the way", () => expect(troubles.filter((said) => !/^502 .*ai-generate-payload$/.test(said))).toEqual([]));
