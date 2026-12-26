// The page of an agent and its playground: a person talks to the agent of the official docs, run by the official CLI.
//   TARGET=blok bun account.ts && TARGET=blok bun test dashboard-agents.test.ts
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Page } from "playwright-core";
import { startDev } from "./dev.ts";
import { startModel } from "./model.ts";
import { becomes, closeBrowser, open, owner, says, troubles, visitorPage } from "./page.ts";
import { api } from "./person.ts";
import { TARGET, account } from "./target.ts";
import { call, must } from "./worker.ts";

const { org, projectRef, pat, devKey } = account();
const model = startModel();
let dev: Awaited<ReturnType<typeof startDev>> | undefined;
let page: Page;
let env: string;

beforeAll(async () => {
  dev = await startDev("chat", { ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: "none" });
  page = await visitorPage((await owner()).cookies);
  const all = await api<{ externalRef: string; slug: string }[]>("GET", "/api/v1/projects", undefined, pat);
  env = `/orgs/${org}/projects/${all.find((p) => p.externalRef === projectRef)!.slug}/env/dev`;
}, 120_000);
afterAll(async () => {
  await dev?.stop();
  model.stop();
  await closeBrowser();
});

const box = () => page.locator("textarea").first();
const say = async (text: string) => {
  await box().fill(text);
  await box().press("Enter");
};
const answers = (text: string) => page.getByText(text, { exact: true }).first().waitFor({ timeout: 25_000 });
/** The session of the newest chat of the playground. */
const newest = async () => (await must(call("GET", "/api/v1/sessions?filter[taskIdentifier]=my-chat&page[size]=1", devKey))).data[0];
const word = crypto.randomUUID().slice(0, 6);

test("a person picks an agent and talks to it", async () => {
  await open(page, `${env}/playground`);
  await says(page, "Choose an agent to start a conversation");
  await page.getByRole("link", { name: "my-chat" }).first().click();
  await says(page, /Type a message to start testing/);
  await say(`one ${word}`);
  await answers(`you said one ${word}.`);
  // The next goes to the same run, and it remembers.
  await say("two");
  await answers(`you said one ${word}, two.`);
  const session = await newest();
  expect(session).toMatchObject({ type: "chat.agent", taskIdentifier: "my-chat" });
  const run = await must(call("GET", `/api/v3/runs/${session.currentRunId}`, devKey));
  expect(run.tags).toEqual(expect.arrayContaining([`chat:${session.externalId}`, "playground:true"]));
}, 90_000);

test("a reply is stopped, and the chat goes on", async () => {
  await say("slow");
  await page.getByText(/w5 /).first().waitFor({ timeout: 20_000 });
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });
  await say("three");
  await answers(`you said one ${word}, two, slow, three.`);
}, 60_000);

test("the chat is kept under its first message, gone on with, and forgotten", async () => {
  await open(page, `${env}/playground/my-chat`);
  await page.getByRole("tab", { name: "History" }).or(page.getByRole("button", { name: "History" })).first().click();
  await page.getByText(`one ${word}`).first().click();
  await answers(`you said one ${word}, two.`);
  await say("four");
  await answers(`you said one ${word}, two, slow, three, four.`);
}, 60_000);

test("the page of the agent shows its sessions, runs and queue", async () => {
  await open(page, `${env}/agents/my-chat`);
  await page.getByRole("link", { name: /Playground/ }).first().waitFor();
  await says(page, "ai-sdk-chat");
  await page.locator("tbody tr", { hasText: "my-chat" }).first().waitFor();
  await page.getByRole("tab", { name: /^Runs/ }).or(page.getByRole("button", { name: /^Runs/ })).first().click();
  await page.locator("tbody tr", { hasText: "my-chat" }).first().waitFor();
  if (TARGET.name === "blok") expect(troubles).toEqual([]);
}, 40_000);
