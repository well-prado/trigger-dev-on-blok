// What was measured of the queues, on their pages and next to a run that waits.
//   TARGET=blok bun account.ts && TARGET=blok bun test dashboard-queue-metrics.test.ts
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Page } from "playwright-core";
import { closeBrowser, open, owner, says, troubles, visitorPage } from "./page.ts";
import { api } from "./person.ts";
import { account } from "./target.ts";
import { call, must, startWorker, until } from "./worker.ts";

let w: Awaited<ReturnType<typeof startWorker>>;
let page: Page;
let env: string;
let waiting: string;

beforeAll(async () => {
  w = await startWorker([{ id: "slow", queue: { name: "busy", concurrencyLimit: 1 } }, { id: "keyed", queue: { name: "shared", concurrencyLimit: 1 } }]);
  const all = await api<{ externalRef: string; slug: string; organization: { slug: string } }[]>("GET", "/api/v1/projects", undefined, account().pat);
  const project = all.find((p) => p.externalRef === w.projectRef)!;
  env = `/orgs/${project.organization.slug}/projects/${project.slug}/env/dev`;
  const slow = [await w.trigger("slow"), await w.trigger("slow"), await w.trigger("slow")];
  await w.done(slow[0]!, (await w.begin(slow[0]!)).snapshot);
  await Bun.sleep(3_000);
  await w.begin(slow[1]!);
  waiting = slow[2]!;
  for (const key of ["acme", "acme", "globex"]) await w.trigger("keyed", { concurrencyKey: key });
  await until(() => must(call("GET", "/api/v1/queues/busy/metrics?type=custom&period=1h", w.key)), (said) => said.startedCount === 2, 60_000);
  page = await visitorPage((await owner()).cookies);
}, 120_000);
afterAll(closeBrowser);

const row = (name: string) => page.getByRole("row").filter({ has: page.getByRole("link", { name, exact: true }) });

test("the busiest queues come first, each with its delay", async () => {
  await open(page, `${env}/concurrency`);
  await row("busy").getByText("At capacity").waitFor();
  await row("shared").getByText("Backlogged").waitFor();
  expect(await row("busy").innerText()).toMatch(/\d(\.\d)?m?s/);
  for (const tile of ["Env saturation", "Backlog", "Scheduling delay p95", "Throttled"]) await says(page, tile);
  await says(page, "bursts up to 600");
}, 60_000);

test("a queue has a page of its own, with its keys", async () => {
  await row("busy").getByRole("link", { name: "busy", exact: true }).click();
  for (const chart of ["Oldest wait", "Queue depth", "Throughput", "Scheduling delay"]) await says(page, chart);
  await says(page, "100% of limit");
  await page.getByText(/^Pause this queue/).first().click();
  await page.getByRole("dialog").getByRole("button", { name: /^Pause|Confirm/ }).first().click();
  await until(() => must(call("GET", "/api/v1/queues/busy?type=custom", w.key)), (queue) => queue.paused);

  await open(page, `${env}/concurrency`);
  await row("shared").getByRole("link", { name: "shared", exact: true }).click();
  await page.getByRole("tab", { name: "Concurrency keys" }).or(page.getByRole("button", { name: "Concurrency keys" })).or(page.getByRole("link", { name: "Concurrency keys" })).first().click();
  await page.getByRole("row").filter({ hasText: "acme" }).first().waitFor();
  await page.getByPlaceholder(/Search keys/).fill("nobody");
  await page.keyboard.press("Enter");
  await page.getByRole("row").filter({ hasText: "acme" }).first().waitFor({ state: "detached" });
}, 60_000);

test("the page of a task shows how deep its queue was, and a waiting run leads to it", async () => {
  await open(page, `${env}/tasks/standard/slow?tab=queue`);
  await says(page, /Wait p95 .*, peak \d queued/);
  await open(page, `${env}/runs/${waiting}`);
  await says(page, /isn't running, so nothing can pick this run up/);
  await page.getByRole("tab", { name: /Detail/ }).or(page.getByRole("button", { name: /^Detail/ })).first().click();
  await page.getByRole("link", { name: "busy" }).first().click();
  await says(page, "Oldest wait");
  expect(troubles).toEqual([]);
}, 60_000);
