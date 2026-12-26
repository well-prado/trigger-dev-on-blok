// How many requests a key may make, and what every answer says about it.
import { expect, test } from "bun:test";
import { account } from "./target.ts";

const a = account();
const auth = (key: string, headers = {}) => ({ headers: { authorization: `Bearer ${key}`, ...headers } });
const get = (path: string, key: string, headers = {}) => fetch(a.url + path, auth(key, headers));
const said = (r: Response) => ({
  limit: r.headers.get("x-ratelimit-limit"),
  remaining: r.headers.get("x-ratelimit-remaining"),
  reset: r.headers.get("x-ratelimit-reset"),
});

async function publicToken(scopes = ["read:runs"]) {
  const r = await fetch(`${a.url}/api/v1/auth/public-tokens`, {
    method: "POST",
    headers: { authorization: `Bearer ${a.prodKey}`, "content-type": "application/json" },
    body: JSON.stringify({ scopes }),
  });
  return ((await r.json()) as { token: string }).token;
}

/** Whether a route tells a limit, and which. */
async function limitOf(path: string, key: string, method = "GET") {
  const r = await fetch(a.url + path, { method, ...auth(key) });
  await r.arrayBuffer();
  return r.headers.get("x-ratelimit-limit");
}

test("each group of routes has its own limit", async () => {
  const projects = `/api/v1/projects/${a.projectRef}`;
  const limits: Record<string, string | null> = {};
  for (const [name, path, key] of [
    ["runs", "/api/v1/runs", a.prodKey],
    ["unknown run", "/api/v3/runs/run_none", a.prodKey],
    ["unknown route", "/api/v1/nothing-here", a.prodKey],
    ["wrong key", "/api/v1/runs", "tr_prod_wrong"],
    ["whoami", "/api/v2/whoami", a.pat],
    ["env vars", `${projects}/envvars/prod`, a.prodKey],
    ["deployments", "/api/v1/deployments", a.prodKey],
    ["current deployment", "/api/v1/deployments/current", a.prodKey],
    ["branches", `${projects}/branches`, a.prodKey],
    ["dev engine", "/engine/v1/dev/config", a.devKey],
    ["packets", "/api/v1/packets/none.json", a.prodKey],
    ["time zones", "/api/v1/timezones", a.prodKey],
    ["token's claims", "/api/v1/auth/jwt/claims", a.prodKey],
    ["realtime", "/realtime/v1/runs/run_none", a.prodKey],
  ] as const) limits[name] = await limitOf(path, key);
  expect(limits).toMatchSnapshot();
});

test("without a key the limit's guard refuses", async () => {
  const answers = [];
  for (const path of ["/api/v1/runs", "/engine/v1/dev/config", "/api/v1/deployments"]) {
    const r = await fetch(a.url + path);
    answers.push([path, r.status, r.headers.get("content-type")?.split(";")[0], await r.json()]);
  }
  expect(answers).toMatchSnapshot();
});

test("the keys of an environment share a budget, two environments don't", async () => {
  const before = said(await get("/api/v1/runs", a.prodKey));
  await get("/api/v1/runs", a.devKey);
  await get(`/api/v1/projects/${a.projectRef}/runs`, a.pat);
  const after = said(await get("/api/v1/runs", a.prodKey));
  expect(Number(before.remaining) - Number(after.remaining)).toBe(1);
  expect(Number(after.reset) - Date.now()).toBeWithin(-1000, 10_001);
});

test("a public token stops at 60 requests a minute", async () => {
  // Starts early in a minute, so the count can't roll over in the middle.
  const into = Date.now() % 60_000;
  if (into > 40_000) await Bun.sleep(60_500 - into);
  const token = await publicToken();
  const answers = await Promise.all(Array.from({ length: 63 }, () => get("/api/v1/runs/run_none/events", token)));
  const refused = answers.filter((r) => r.status === 429);
  expect(refused.length).toBe(3);
  const { limit, remaining, reset } = said(refused[0]);
  expect({ limit, remaining }).toEqual({ limit: "60", remaining: "0" });
  expect(Number(reset) % 60_000).toBe(0);
  expect(refused[0].headers.get("content-type")).toStartWith("application/problem+json");
  const body = (await refused[0].json()) as Record<string, unknown>;
  expect(body.reset).toBe(Number(reset));
  expect(JSON.parse(JSON.stringify({ ...body, reset: 0, secondsUntilReset: 0 }).replaceAll(/[\d.]+ seconds/g, "N seconds"))).toMatchSnapshot();
  // Another token starts its own count. Two of the same scopes made in one second are one token.
  expect(said(await get("/api/v1/runs/run_none/events", await publicToken(["read:runs", "read:tags"]))).remaining).toBe("59");
}, 90_000);

test("a secret key stops after a burst of 750 and gets 250 back every 10 s", async () => {
  const send = (n: number) => Promise.all(Array.from({ length: n }, () => get("/api/v3/runs/run_none", a.devKey)));
  const statuses: number[] = [];
  // Starts right after some came back, so none does in the middle of the burst.
  await Bun.sleep(Number(said(await get("/api/v3/runs/run_none", a.devKey)).reset) - Date.now() + 100);
  const started = Date.now();
  while (!statuses.includes(429) && Date.now() - started < 60_000) for (const r of await send(100)) statuses.push(r.status);
  const refused = statuses.indexOf(429);
  expect(refused).toBeGreaterThanOrEqual(600);
  const r = await get("/api/v3/runs/run_none", a.devKey);
  expect(r.status).toBe(429);
  await Bun.sleep(Number(said(r).reset) - Date.now() + 200);
  const again = said(await get("/api/v3/runs/run_none", a.devKey));
  expect(Number(again.remaining)).toBeWithin(150, 250);
}, 120_000);
