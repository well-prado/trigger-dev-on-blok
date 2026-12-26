// A run whose payload is a file, replayed into another environment, by itself and by an action over many: the file goes with it.
//   TARGET=blok bun account.ts && TARGET=blok bun test dashboard-replays.test.ts
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Page } from "playwright-core";
import { deployer } from "./deployer.ts";
import { becomes, closeBrowser, open, owner, says, visitorPage } from "./page.ts";
import { api } from "./person.ts";
import { account } from "./target.ts";
import { call, must } from "./worker.ts";

const { org, projectRef, pat, devKey, prodKey } = account();
let page: Page;
let project: string;

beforeAll(async () => {
  page = await visitorPage((await owner()).cookies);
  const all = await api<{ externalRef: string; slug: string }[]>("GET", "/api/v1/projects", undefined, pat);
  project = `/orgs/${org}/projects/${all.find((p) => p.externalRef === projectRef)!.slug}`;
  await (await deployer({ projectRef, pat })).deploy([{ id: "keeps-files" }]);
  await open(page, `${project}/env/dev`);
}, 60_000);
afterAll(closeBrowser);

/** A run in dev whose payload is a file. */
async function kept(tag: string, body: string | null) {
  const { presignedUrl, storagePath } = await must(call("PUT", `/api/v2/packets/${encodeURIComponent(`${tag}/${crypto.randomUUID()}.json`)}`, devKey));
  if (body !== null) expect((await fetch(presignedUrl, { method: "PUT", body, headers: { "content-type": "application/json" } })).status).toBe(200);
  return (await must(call("POST", "/api/v1/tasks/keeps-files/trigger", devKey, { payload: storagePath, options: { payloadType: "application/store", tags: [tag], delay: "1h" } }))).id as string;
}
/** The payload of the runs of that tag in prod, as each reads it with the key of prod. */
async function read(tag: string) {
  const { data } = await must(call("GET", `/api/v1/runs?filter[tag]=${tag}`, prodKey));
  return Promise.all(data.map(async ({ id }: { id: string }) => {
    const { payloadPresignedUrl } = await must(call("GET", `/api/v3/runs/${id}`, prodKey));
    return (await fetch(payloadPresignedUrl)).json();
  }));
}
const tagOf = () => `file-${crypto.randomUUID().slice(0, 8)}`;

test("one run", async () => {
  const tag = tagOf();
  const id = await kept(tag, '{"big":1}');
  await open(page, `${project}/env/dev/runs/${id}`);
  await page.getByRole("button", { name: /^Replay run/ }).click();
  const dialog = page.getByRole("dialog");
  // The editor takes the focus when it is ready, which would close the list.
  await dialog.locator(".cm-focused").waitFor();
  await dialog.getByRole("combobox").filter({ hasText: /Dev/i }).first().click();
  await page.getByRole("option", { name: /Production/ }).click();
  await dialog.getByRole("button", { name: /^Replay run/ }).click();
  await page.waitForURL(/env\/prod\/runs\/run_/);
  await becomes(() => read(tag), [{ big: 1 }]);
}, 40_000);

test("an action over many, which counts a file that is gone as failed", async () => {
  const tag = tagOf();
  await kept(tag, '{"n":1}');
  await kept(tag, '{"n":2}');
  await kept(tag, null);
  await open(page, `${project}/env/dev/runs?tags=${tag}&bulkInspector=show&mode=filter&action=replay`);
  const form = page.locator("#bulk-action-form");
  await form.getByRole("combobox").filter({ hasText: /Dev|Same/i }).first().click();
  await page.getByRole("option", { name: /Production/ }).click();
  await form.getByRole("button", { name: /^Replay ~?3 runs/ }).click();
  await page.getByRole("dialog").last().getByRole("button", { name: /^Replay/ }).click();
  await says(page, /2 replayed successfully|2 replayed/);
  await becomes(async () => (await read(tag)).map((p: { n: number }) => p.n).sort(), [1, 2]);
}, 60_000);
