// A real browser on the dashboard of the server under test, signed in as somebody.
import { chromium, type Browser as Chromium, type Page } from "playwright-core";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Browser, signIn } from "./person.ts";
import { TARGET, account } from "./target.ts";

let started: Promise<Chromium> | undefined;
export const closeBrowser = async () => (await started)?.close();

/** Who made the account. The server sends few sign-in links in a row, so the last sign-in is kept for the next time. */
export async function owner() {
  const { org } = account();
  const kept = `.contract/session-${TARGET.name}.json`;
  const me = new Browser();
  if (existsSync(kept)) for (const [key, value] of Object.entries(JSON.parse(readFileSync(kept, "utf8")))) me.cookies.set(key, value as string);
  const { status, headers } = await me.open(`/orgs/${org}/settings`);
  if (status !== 200 && !headers.get("location")?.endsWith("/confirm-basic-details")) await signIn(me, `${org.split("-").slice(0, 2).join("-")}@example.com`);
  writeFileSync(kept, JSON.stringify(Object.fromEntries(me.cookies)), { mode: 0o600 });
  return me;
}

/** What went wrong in the pages: an exception, or an answer the server should never give (the official's own product analytics, `/ph/`, has nowhere to go here, and its first page complains of its own hydration, #421). */
export const troubles: string[] = [];

export async function visitorPage(cookies: Map<string, string> = new Map()): Promise<Page> {
  const browser = await (started ??= chromium.launch({ executablePath: process.env.CHROMIUM }));
  const context = await browser.newContext({ baseURL: TARGET.url, viewport: { width: 1600, height: 1000 }, reducedMotion: "reduce", permissions: ["clipboard-read", "clipboard-write"] });
  await context.addCookies([...cookies].map(([name, value]) => ({ name, value, url: TARGET.url })));
  context.setDefaultTimeout(10_000);
  const page = await context.newPage();
  page.on("pageerror", (error) => !error.message.includes("React error #421") && troubles.push(`${page.url()}: ${error.message}`));
  page.on("response", (res) => res.status() >= 500 && !new URL(res.url()).pathname.startsWith("/ph/") && troubles.push(`${res.status()} ${res.request().method()} ${res.url()}`));
  return page;
}

/** Opens a page and waits until its data is on it. */
export async function open(page: Page, path: string): Promise<void> {
  await page.goto(path, { waitUntil: "load" });
  if (page.url().endsWith("/confirm-basic-details")) {
    // Somebody new says their name first.
    await page.getByPlaceholder("Your full name").fill("Ada Lovelace");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL((url) => !url.pathname.endsWith("/confirm-basic-details"));
    return open(page, path);
  }
  await page.locator("#app *, body > div *").first().waitFor();
}

/** What the server says it did. */
export const says = (page: Page, text: string | RegExp) => page.getByText(text).first().waitFor();

/** What `now` gives, once it is `wanted`. */
export async function becomes<T>(now: () => Promise<T>, wanted: T) {
  let last: T;
  for (let i = 0; i < 40; i += 1) {
    if (Bun.deepEquals((last = await now()), wanted)) return;
    await Bun.sleep(200);
  }
  throw new Error(`it stayed ${JSON.stringify(last!)} and should be ${JSON.stringify(wanted)}`);
}
