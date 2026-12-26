// The screens of a buffered task: its page, the runs its windows became, the test of its items and the replay of a window.
//   TARGET=blok bun account.ts && TARGET=blok bun test dashboard-buffered.test.ts
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Page } from "playwright-core";
import { deployer } from "./deployer.ts";
import { becomes, closeBrowser, open, owner, says, troubles, visitorPage } from "./page.ts";
import { api } from "./person.ts";
import { must } from "./worker.ts";

let page: Page;
let project: string;
let d: Awaited<ReturnType<typeof deployer>>;
const PAGE = "tasks/buffered/send-mails";

beforeAll(async () => {
  d = await deployer();
  await d.deploy([{ id: "send-mails", triggerSource: "buffer", buffer: { maxItems: 3, maxDelay: "15m" } }, { id: "plain" }]);
  page = await visitorPage((await owner()).cookies);
  const all = await api<{ externalRef: string; slug: string; organization: { slug: string } }[]>("GET", "/api/v1/projects", undefined, d.pat);
  const mine = all.find((p) => p.externalRef === d.projectRef)!;
  project = `/orgs/${mine.organization.slug}/projects/${mine.slug}/env/prod`;
  const items = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ payload: { n }, options: n > 6 ? {} : { bufferKey: "ana", tags: [`t${n}`] } }));
  await must(d.call("POST", "/api/v1/tasks/send-mails/buffer", { items }, d.secretKey));
  await d.trigger("send-mails");
  await listed(4);
}, 60_000);
afterAll(closeBrowser);

type Listed = { id: string };
const runs = async (): Promise<Listed[]> => (await must(d.call("GET", "/api/v1/runs?filter[taskIdentifier]=send-mails", undefined, d.secretKey))).data;
/** The run of a window of one key; the list does not say it. */
const ofKey = async (key: string) => (await Promise.all((await runs()).map(({ id }) => d.run(id)))).find((run) => run.buffer?.bufferKey === key);
const listed = (count: number) => d.until(runs, (all: Listed[]) => all.length === count, 30_000);
/** The items, the key and how full the window of each run in the table was. */
const rows = async () => (await page.locator("tbody tr").allInnerTexts()).map((text) => [/(\d) \/ 3/.exec(text)?.[1] ?? null, /\bana\b/.test(text) ? "ana" : null]).toSorted();
/** Puts text in the editor in place of what it has. */
async function write(text: string) {
  await page.locator(".cm-content").first().click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.evaluate((said) => navigator.clipboard.writeText(said), text);
  await page.keyboard.press("ControlOrMeta+v");
}

test("the page counts runs by buffer key and by size", async () => {
  // The address of another kind of task leads here.
  await page.goto(`${project}/tasks/standard/send-mails`);
  await page.waitForURL(/\/tasks\/buffered\/send-mails/);
  await says(page, "Buffered task");
  await says(page, "2.5× fewer runs than items");
  await says(page, "median 3");
  await says(page, "15m");
  for (const legend of ["ana", "No key"]) await says(page, legend);
  await becomes(rows, [["3", "ana"], ["3", "ana"], ["3", null], [null, null]].toSorted());
}, 40_000);

test("one buffer key's runs", async () => {
  await open(page, `${project}/${PAGE}?bufferKey=ana`);
  await says(page, "3.0× fewer runs than items");
  await becomes(rows, [["3", "ana"], ["3", "ana"]]);
  await open(page, `${project}/${PAGE}?bufferKey=nobody`);
  await says(page, "No runs in this period");
}, 40_000);

test("the queue is paused from the page", async () => {
  await open(page, `${project}/${PAGE}?tab=queue`);
  await page.getByRole("button", { name: /^Pause/ }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: /^Pause/ }).click();
  await page.getByRole("button", { name: /^Resume/ }).first().waitFor();
}, 40_000);

test("a run says how its window closed, and is replayed with other items", async () => {
  const { id } = await ofKey("ana");
  await open(page, `${project}/runs/${id}`);
  await page.getByRole("button", { name: /^Detail/ }).or(page.getByRole("tab", { name: /^Detail/ })).first().click();
  await says(page, /3 items, .+ after the first/);
  await page.getByRole("button", { name: /^Replay/ }).first().click();
  await says(page, "The replay runs once with the items in this array");
  await write('[{ "n": 10 }, { "n": 11 }]');
  await page.getByRole("dialog").getByRole("button", { name: /^Replay run/ }).click();
  await page.waitForURL((url) => /\/runs\/run_/.test(url.pathname) && !url.pathname.includes(id));
  const replay = /run_\w+/.exec(page.url())![0];
  const { payload, buffer } = await d.run(replay);
  expect([payload, buffer.itemCount, buffer.bufferKey]).toEqual([[{ n: 10 }, { n: 11 }], 2, "ana"]);
}, 60_000);

test("test items go through the buffer", async () => {
  await open(page, `${project}/test/tasks/send-mails`);
  await says(page, "Test items go through the buffer like");
  await write("[1, 2, 3]");
  await page.getByText("Send each array element as an item").click();
  await page.locator("#bufferKey").fill("tried");
  await page.locator("#idempotencyKey").fill(crypto.randomUUID());
  await page.getByRole("button", { name: /^Buffer 3 items/ }).click();
  await page.waitForURL(/\/tasks\/buffered\/send-mails/);
  await says(page, "3 items buffered. The run appears when the window closes.");
  const run = await d.until(() => ofKey("tried"), (found: unknown) => found !== undefined, 30_000);
  expect([run.buffer.itemCount, run.buffer.closeReason, run.isTest, run.payload]).toEqual([3, "count", true, [1, 2, 3]]);
}, 60_000);

test("test items that cannot be buffered are refused, and say why", async () => {
  await open(page, `${project}/test/tasks/send-mails`);
  await write("{");
  const send = () => page.getByRole("button", { name: /^Buffer \d/ }).click();
  await send();
  await says(page, "The payload isn't valid JSON");
  await write(JSON.stringify("x".repeat(128 * 1024)));
  await send();
  await says(page, /Couldn't buffer the test items: .*at most 128KB/);
}, 60_000);

test("the limits page says how many items may be added", async () => {
  await open(page, `${project}/limits`);
  await says(page, "Buffered tasks ingest rate limit");
  await says(page, "API rate limit");
}, 40_000);

test("the pages had no trouble", () => expect(troubles).toEqual([]));
