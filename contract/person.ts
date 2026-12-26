// A new person on the server under test, who signed up the way the official CLI has them do it: magic link, then CLI login (PKCE).
import { createHash, randomBytes } from "node:crypto";
import { TARGET } from "./target.ts";

export class Browser {
  readonly cookies = new Map<string, string>();

  async open(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    // The dashboard refuses a form that does not come from its own pages.
    headers.set("origin", TARGET.url);
    headers.set("sec-fetch-site", "same-origin");
    const res = await fetch(new URL(path, TARGET.url), { ...init, headers, redirect: "manual" });
    for (const line of res.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const at = pair.indexOf("=");
      this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return res;
  }
}

export async function api<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
  const res = await fetch(new URL(path, TARGET.url), {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

export async function signIn(browser: Browser, email: string) {
  const since = new Date();
  await browser.open("/login/magic", { method: "POST", body: new URLSearchParams({ action: "send", email }) });
  const link = await TARGET.magicLink(email, since);
  const res = await browser.open(link);
  const to = res.headers.get("location") ?? "";
  if (res.status !== 302 || to.startsWith("/login")) throw new Error(`the magic link did not sign in (${res.status} ${to})`);
}

export async function cliToken(browser: Browser): Promise<string> {
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
  const { authorizationCode } = await api<{ authorizationCode: string }>("POST", "/api/v1/authorization-code", {
    codeChallenge,
    codeChallengeMethod: "S256",
  });
  const page = `/account/authorization-code/${authorizationCode}`;
  const res = await browser.open(page, { method: "POST", body: new URLSearchParams() });
  const text = await res.text();
  const approvalCode = text.match(/"approvalCode\\?":\\?"([^"\\]+)/)?.[1];
  if (!approvalCode) throw new Error(`the CLI login was not approved (${res.status}): ${text.slice(0, 300)}`);
  const { token } = await api<{ token: { token: string } | null }>("POST", "/api/v1/token", {
    authorizationCode,
    codeVerifier,
    approvalCode,
  });
  if (!token) throw new Error("the approved CLI login gave no token");
  return token.token;
}

/** Signs up, and stays signed in to the dashboard. */
export async function visitor(email: string) {
  const browser = new Browser();
  await signIn(browser, email);
  return { browser, pat: await cliToken(browser) };
}

/** Signs up and gives a personal access token. */
export async function person(email: string): Promise<string> {
  return (await visitor(email)).pat;
}
