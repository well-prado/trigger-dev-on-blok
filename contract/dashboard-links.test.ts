// Every link of the dashboard leads somewhere: from the home page of a project, through its menus, each page once for its kind.
//   TARGET=blok bun account.ts && TARGET=blok bun test dashboard-links.test.ts
import { afterAll, expect, test } from "bun:test";
import type { Page } from "playwright-core";
import { closeBrowser, owner, troubles, visitorPage } from "./page.ts";
import { TARGET, account } from "./target.ts";

afterAll(closeBrowser);
const { org } = account();

/** One page of each kind is enough: the parts of an address that name one thing are left out. */
const kindOf = (path: string) => path.replace(/^\/orgs\/(?!new\b)[^/]+/, "/orgs/*").replace(/\/projects\/[^/]+/, "/projects/*").replace(/\/env\/[^/]+/, "/env/*").replace(/\/[a-z]+_[A-Za-z0-9]{8,}/g, "/*").replace(/\/tasks\/([a-z]+)\/[^/]+/, "/tasks/$1/*").replace(/\/models\/(?!compare)[^/]+/, "/models/*").replace(/\/test\/tasks\/[^/]+/, "/test/tasks/*").replace(/\/key\/[^/]+/, "/key/*");

/** The menus around every page are opened once. */
const opened = new Set<string>();
/** The addresses a page leads to, with those of its closed menus. */
async function linksOf(page: Page): Promise<string[]> {
  const found = new Set<string>();
  const read = async () => { for (const href of await page.locator("a[href]").evaluateAll((all) => all.map((a) => (a as HTMLAnchorElement).href))) found.add(href); };
  // Some pages lead on to another by themselves.
  await read().catch(async () => { await page.waitForLoadState("load"); await read(); });
  for (const menu of await page.locator('[aria-haspopup]:visible').all()) {
    const named = await menu.evaluate((m) => (m.closest("main") ? location.pathname : "") + (m.getAttribute("aria-label") ?? m.textContent)).catch(() => undefined);
    if (named === undefined || opened.has(named)) continue;
    opened.add(named);
    await menu.click({ timeout: 1_000 }).catch(() => {});
    await read();
    // A menu may hold others, which open when pointed at.
    for (const inner of await page.locator('[data-radix-popper-content-wrapper] [aria-haspopup]:visible').all()) {
      await inner.hover({ timeout: 1_000 }).catch(() => {});
      await page.waitForTimeout(150);
      await read();
    }
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  }
  return [...found].filter((href) => href.startsWith(TARGET.url)).map((href) => href.slice(TARGET.url.length).replace(/#.*/, "")).filter((path) => !/^\/(logout|api|resources|login)\b|\/connect-to-slack$/.test(path));
}

test("every link of the menus and pages opens", async () => {
  const { cookies } = await owner();
  const broken: string[] = [];
  const seen = new Set<string>();
  const next = [`/orgs/${org}`, `/orgs/${org}/settings`, "/account"];
  let looking = 0;
  const look = async () => {
    const page = await visitorPage(cookies);
    while (next.length || looking) {
      const path = next.shift();
      if (path === undefined) { await Bun.sleep(100); continue; }
      const kind = kindOf(path.split("?")[0]!);
      if (seen.has(kind)) continue;
      seen.add(kind);
      looking += 1;
      try {
        const res = await page.goto(path, { waitUntil: "load" });
        await page.locator("main, h1, h2").first().waitFor();
        await page.waitForLoadState("networkidle", { timeout: 1_500 }).catch(() => {});
        if (!res || res.status() >= 400) broken.push(`${res?.status()} ${path}`);
        else next.push(...(await linksOf(page)));
      } finally {
        looking -= 1;
      }
    }
  };
  await Promise.all([look(), look(), look(), look()]);
  if (process.env.LINKS) console.log([...seen].sort().join("\n"));
  expect(broken).toEqual([]);
  expect(seen.size).toBeGreaterThan(40);
  expect(troubles).toEqual([]);
}, 240_000);
