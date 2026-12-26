// Every action of the webhook screens, pressed in a browser, on a project of its own.
//   TARGET=blok bun account.ts && TARGET=blok bun test dashboard-webhooks.test.ts
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { discordVerifierConfig, githubVerifierConfig, stripeVerifierConfig } from "@trigger.dev/core/webhooks";
import type { Page } from "playwright-core";
import { becomes, closeBrowser, open, owner, says, troubles, visitorPage } from "./page.ts";
import { api } from "./person.ts";
import { TARGET, account } from "./target.ts";
import { call, startWorker } from "./worker.ts";

const preset = (name: string, config: object, more: object = {}) => ({ source: name, verifierArtifact: { kind: "preset", preset: name, config, ...more } });
const github = githubVerifierConfig();
const SOURCES = {
  shop: { ...preset("stripe", stripeVerifierConfig()), secretProvisioning: "provider" },
  code: { ...preset("github", github), secretProvisioning: "integrator" },
  chat: { ...preset("discord", discordVerifierConfig(), { handshake: { matchPath: "type", matchValue: "0", respondStatus: 204 } }), secretProvisioning: "provider" },
  phone: { source: "whatsapp", verifierArtifact: { ...preset("github", github).verifierArtifact, getHandshake: { matchParam: "hub.mode", matchValue: "subscribe", tokenParam: "hub.verify_token", challengeParam: "hub.challenge" } } },
  notes: { source: "notion", verifierArtifact: { ...preset("github", github).verifierArtifact, secretCapture: { bodyPath: "verification_token" } } },
};
type Endpoint = { id: string; declaredId: string; url: string; status: string };

let page: Page;
let env: string;
let key: string;
let ids: Record<string, Endpoint>;

const hooks = async (method: string, path: string, body?: unknown) => (await call(method, `/api/v1/webhooks${path}`, key, body)).body;
/** What a provider gets from the address of an endpoint. */
const provider = (id: string, body: string, headers: Record<string, string> = {}, query = "", method = "POST") =>
  fetch(new URL(new URL(ids[id]!.url).pathname + query, TARGET.url), { method, headers: { "content-type": "application/json", ...headers }, ...(method === "POST" ? { body } : {}) });
/** The answer to a push GitHub signs with `secret`. */
const push = async (secret: string, event: object = { ref: crypto.randomUUID() }) => {
  const body = JSON.stringify(event);
  return (await provider("code", body, { "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`, "x-github-event": "push", "x-github-delivery": crypto.randomUUID() })).status;
};
const at = (id: string, tab: string) => open(page, `${env}/webhooks/endpoints/${ids[id]!.id}?tab=${tab}`);
const button = (text: string | RegExp) => page.getByRole("button", { name: text, exact: typeof text === "string" }).first();
const dialog = () => page.getByRole("dialog").last();
const press = (text: string | RegExp) => dialog().getByRole("button", { name: text, exact: typeof text === "string" }).click();
const closed = () => page.getByRole("dialog").waitFor({ state: "detached" });
/** The value of the read-only field a window shows once. */
const shown = () => dialog().locator("input[readonly]").first().inputValue();

async function signature(mode: RegExp) {
  await page.getByRole("combobox").filter({ hasText: /^(signed|simulate|unsigned|tampered)$/ }).first().click();
  await page.getByRole("option", { name: mode }).click();
}
async function write(text: string) {
  await button("Body").click();
  await page.locator(".cm-content").first().click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
}
/** Sends what is written, and opens the delivery it became. */
async function delivered() {
  await button("Send event").click();
  await says(page, "HTTP 200");
  await page.getByRole("link", { name: /View delivery/ }).click();
  await page.waitForURL(/\/webhooks\/deliveries\/whd_/);
  return page.url().match(/whd_\w+/)![0];
}

beforeAll(async () => {
  const worker = await startWorker([]);
  key = worker.key;
  const task = (endpointId: string, id: string, filter?: string) => ({ endpointId, target: { type: "task", id, taskId: id, ...(filter ? { filter } : {}) } });
  await worker.register([{ id: "on-paid", triggerSource: "webhook" }, { id: "on-push", triggerSource: "webhook" }] as never, undefined, {
    webhookEndpoints: Object.entries(SOURCES).map(([id, source]) => ({ id, filePath: "src/hooks.ts", exportName: id, ...source })),
    webhookSubscribers: [task("shop", "on-paid", "event.type == 'invoice.paid'"), task("code", "on-push"), task("notes", "on-push")],
  });
  ids = Object.fromEntries((await hooks("GET", "/endpoints")).data.map((e: Endpoint) => [e.declaredId, e]));
  const all = await api<{ externalRef: string; slug: string; organization: { slug: string } }[]>("GET", "/api/v1/projects", undefined, account().pat);
  const mine = all.find((p) => p.externalRef === worker.projectRef)!;
  env = `/orgs/${mine.organization.slug}/projects/${mine.slug}/env/dev`;
  page = await visitorPage((await owner()).cookies);
  await open(page, `${env}/webhooks`);
}, 60_000);
afterAll(closeBrowser);

test("a secret is set, and changed for another while the older still works for a time", async () => {
  await at("code", "settings");
  await button("Set signing secret").click();
  await dialog().getByRole("textbox").fill("whsec_first");
  await press("Save secret");
  await closed();
  expect(await push("whsec_first")).toBe(200);
  await button("Regenerate secret").click();
  await press("Generate secret");
  await says(page, "Copy this now");
  const made = await shown();
  await press("Done");
  expect([await push(made), await push("whsec_first"), await push("whsec_wrong")]).toEqual([200, 200, 400]);
  await button("Clear signing secret").click();
  await press("Clear signing secret");
  await closed();
  await becomes(() => push(made), 400);
  await at("code", "settings");
  await button("Generate secret").click();
  await press("Generate secret");
  await says(page, "Copy this now");
  expect(await push(await shown())).toBe(200);
  await press("Done");
}, 60_000);

test("a test event is signed, skips the signature or is refused", async () => {
  await hooks("PUT", "/endpoints/shop/secret", { secret: "whsec_shop" });
  await at("shop", "test");
  await signature(/^Unsigned/);
  await button("Send event").click();
  await says(page, "HTTP 400");
  await signature(/^Tampered/);
  await button("Send event").click();
  await says(page, "HTTP 400");
  await signature(/^Signed/);
  await write('{"id":"evt_a","type":"invoice.paid"}');
  await delivered();
  await says(page, "invoice.paid");
  await button(/^Targets/).click();
  await says(page, "on-paid");
  await at("shop", "test");
  await signature(/^Simulate/);
  await write('{"id":"evt_b","type":"invoice.voided"}');
  await delivered();
  await says(page, "Filtered");
}, 60_000);

test("a test event comes from the library, or from an older delivery, and runs again from its page", async () => {
  await at("shop", "test");
  await button("Library").click();
  await page.getByPlaceholder("Webhook type or topic").fill("invoice.paid");
  await button("invoice.paid").click();
  await page.locator(".cm-content", { hasText: "amount_due" }).first().waitFor();
  const first = await delivered();
  // The official's list is a copy that comes a moment later.
  await becomes(async () => {
    await at("shop", "deliveries");
    return await page.locator(`tbody a[href*="${first}"]`).first().waitFor({ timeout: 2_500 }).then(() => true, () => false);
  }, true);
  await at("shop", "test");
  await button("Replay").click();
  await button(new RegExp(first)).click();
  await page.locator(".cm-content", { hasText: "evt_1MhUT7E0b6fckueShdwYrsWN" }).first().waitFor();
  await open(page, `${env}/webhooks/deliveries/${first}`);
  await button("Replay").click();
  await page.waitForURL((url) => /\/deliveries\/whd_/.test(url.pathname) && !url.pathname.includes(first));
  await button(/^Targets/).click();
  await says(page, "on-paid");
}, 60_000);

test("an endpoint stops taking deliveries, and takes them again", async () => {
  await at("shop", "settings");
  await button("Disable…").click();
  await press("Disable endpoint");
  await closed();
  await becomes(async () => (await provider("shop", "{}")).status, 404);
  await button("Enable").click();
  await becomes(async () => (await provider("shop", "{}")).status, 400);
}, 40_000);

test("a verify token answers the provider's question", async () => {
  await at("phone", "settings");
  await button("Generate verify token").click();
  await press(/^Generate/);
  await dialog().locator("input[readonly]").first().waitFor();
  const token = await shown();
  await press("Done");
  const ask = async (t: string) => await (await provider("phone", "", {}, `?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(t)}&hub.challenge=c-1`, "GET")).text();
  expect(await ask(token)).toBe("c-1");
  expect(await ask("other")).not.toBe("c-1");
}, 40_000);

test("a secret the provider sends is shown until it is hidden, and taken again after it is cleared", async () => {
  const sent = (token: string) => provider("notes", JSON.stringify({ verification_token: token }));
  await sent("secret_first");
  await at("notes", "settings");
  await button("Hide token").click();
  await button("Hide token").waitFor({ state: "detached" });
  await button(/^Clear /).click();
  await press(/^Clear /);
  await closed();
  await sent("secret_second");
  await at("notes", "settings");
  await button("Hide token").waitFor();
}, 40_000);

test("a waiter is canceled", async () => {
  await hooks("POST", "/endpoints/code/waiters", { match: { "event.ref": `release-${crypto.randomUUID()}` }, timeout: "1d" });
  await at("code", "waiters");
  await says(page, /event\.ref = "release-/);
  await page.locator("tbody tr").first().getByRole("button", { name: "Cancel" }).click();
  await page.getByText(/event\.ref = "release-/).waitFor({ state: "detached" });
}, 40_000);

test("the endpoints are filtered, and give a prompt that connects them", async () => {
  await open(page, `${env}/webhooks`);
  const rows = page.locator("tbody tr");
  await becomes(() => rows.count(), 5);
  await rows.filter({ hasText: "code" }).first().getByRole("button", { name: /prompt/i }).click();
  await becomes(async () => (await page.evaluate(() => navigator.clipboard.readText())).includes("github"), true);
  await page.getByPlaceholder(/Search tenant/).fill(`nobody-${crypto.randomUUID()}`);
  await page.keyboard.press("Enter");
  await rows.filter({ hasText: "shop" }).waitFor({ state: "detached" });
  await open(page, `${env}/webhooks?sources=stripe`);
  await rows.filter({ hasText: "shop" }).waitFor();
  expect(await rows.filter({ hasText: "code" }).count()).toBe(0);
}, 40_000);

test("no page broke on the way", () => expect(troubles).toEqual([]));
