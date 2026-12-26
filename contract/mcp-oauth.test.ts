// How an agent signs in to the MCP server by itself: it registers, its person agrees on a page, and it gets tokens of its own.
//   TARGET=blok bun account.ts && TARGET=blok bun test mcp-oauth.test.ts
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { agent, ask, closeAgents, decide, linkIn, URL_OF_MCP } from "./agent.ts";
import { type Browser, visitor } from "./person.ts";
import { TARGET } from "./target.ts";
import { call, must } from "./worker.ts";

type Json = Record<string, any>;
const SERVER = URL_OF_MCP.origin;
const RESOURCE = `${SERVER}/mcp`;
const BACK = "http://localhost:43110/callback";
const READS = "read:alerts read:batch read:branches read:deployments read:environments read:errors read:organizations read:projects read:prompts read:query read:queues read:runs read:sessions read:tasks read:waitpoints read:webhooks".split(" ");

let me: Browser;
let pat: string;
let org: Json;
let projectRef: string;
let client: string;

const send = async (path: string, body: URLSearchParams | object, type?: string) => {
  const form = body instanceof URLSearchParams;
  const res = await fetch(new URL(path, SERVER), { method: "POST", headers: { "content-type": type ?? (form ? "application/x-www-form-urlencoded" : "application/json") }, body: form ? body.toString() : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: (text ? JSON.parse(text) : null) as Json };
};
const register = (more: object = {}) => send("/oauth/register", { redirect_uris: [BACK], client_name: "Contract", ...more });
const token = (form: Record<string, string>) => send("/oauth/token", new URLSearchParams(form));

/** An agent that asks to sign in, as far as the page its person sees. */
async function start(more: Record<string, string | null> = {}, who = me) {
  const verifier = randomBytes(32).toString("base64url");
  const asked = { client_id: client, redirect_uri: BACK, response_type: "code", code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", resource: RESOURCE, state: "s t&1", ...more };
  const res = await who.open(`${SERVER}/oauth/authorize?${new URLSearchParams(Object.entries(asked).filter((pair): pair is [string, string] => pair[1] !== null))}`);
  const location = res.headers.get("location") ?? "";
  return { status: res.status, location, verifier, body: await res.text(), client: asked.client_id! };
}
/** What the person's click on that page does: the address the browser is sent to. */
async function answer(page: string, decision: string, who = me) {
  const shown = (await (await who.open(new URL(page, SERVER).href)).text()).replaceAll("\\/", "/");
  const csrfToken = /"?csrfToken"?[^A-Za-z0-9_-]+([A-Za-z0-9_.-]{20,})/.exec(shown)?.[1] ?? "";
  const res = await who.open(new URL(page, SERVER).href, { method: "POST", body: new URLSearchParams({ csrfToken, decision }) });
  return { shown, status: res.status, location: res.headers.get("location") ?? "" };
}
/** The whole sign-in: the tokens of an agent. */
async function connect(scope: string | null = null, who = me) {
  const { location, verifier, client } = await start({ scope }, who);
  const back = new URL((await answer(location, "approve", who)).location);
  const form = { grant_type: "authorization_code", code: back.searchParams.get("code")!, client_id: client, redirect_uri: BACK, code_verifier: verifier };
  const { status, body } = await token({ ...form, resource: RESOURCE });
  expect({ status, body }).toMatchObject({ status: 200 });
  return { ...(body as { access_token: string; refresh_token: string; scope: string; expires_in: number }), form };
}
const isIn = async (bearer: string) => (await fetch(RESOURCE, { method: "POST", headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' })).status;

beforeAll(async () => {
  ({ browser: me, pat } = await visitor(`oauth-${crypto.randomUUID().slice(0, 8)}@example.com`));
  org = await must(call("POST", "/api/v1/orgs", pat, { title: "Agents" }));
  projectRef = (await must(call("POST", `/api/v1/orgs/${org.slug}/projects`, pat, { name: "Work" }))).externalRef;
  client = (await register()).body.client_id;
}, 60_000);
afterAll(closeAgents);

test("a stranger is told where to sign in, and what the server can do", async () => {
  const refused = await fetch(RESOURCE, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' });
  expect(refused.status).toBe(401);
  const metadata = /resource_metadata="([^"]+)"/.exec(refused.headers.get("www-authenticate") ?? "")![1]!;
  for (const path of [metadata, `${SERVER}/.well-known/oauth-protected-resource`, `${SERVER}/.well-known/oauth-protected-resource/mcp`]) {
    const about = (await (await fetch(path)).json()) as Json;
    expect(about).toEqual({ resource: RESOURCE, authorization_servers: [SERVER], bearer_methods_supported: ["header"], scopes_supported: expect.arrayContaining([...READS, "read:envvars", "manage:project", "trigger:tasks", "write:runs"]) });
    expect(about.scopes_supported).toHaveLength(32);
  }
  const res = await fetch(`${SERVER}/.well-known/oauth-authorization-server`, { headers: { origin: "https://agent.example.com" } });
  expect(res.headers.get("access-control-allow-origin")).toBe("*");
  expect(await res.json()).toEqual({
    issuer: SERVER, authorization_endpoint: `${SERVER}/oauth/authorize`, token_endpoint: `${SERVER}/oauth/token`, registration_endpoint: `${SERVER}/oauth/register`, revocation_endpoint: `${SERVER}/oauth/revoke`,
    response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"], scopes_supported: expect.any(Array), authorization_response_iss_parameter_supported: true, client_id_metadata_document_supported: true,
  });
});

test("an agent registers, with addresses that are its own computer or a known app", async () => {
  const first = await register();
  expect(first).toMatchObject({ status: 201, body: { client_id: client, client_id_issued_at: expect.any(Number), redirect_uris: [BACK], client_name: "Contract", token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] } });
  expect((await register({ client_name: "Another" })).body.client_id).not.toBe(client);
  expect((await register({ redirect_uris: ["https://vscode.dev/redirect", "http://127.0.0.1:33418/", "cursor://anysphere.cursor-mcp/oauth/callback"] })).body.redirect_uris).toEqual(["cursor://anysphere.cursor-mcp/oauth/callback", "http://127.0.0.1:33418/"]);
  expect((await register({ redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] })).status).toBe(201);
  for (const uri of ["https://evil.example.com/cb", "https://claude.ai/other", "https://claude.ai:444/api/mcp/auth_callback", "http://localhost.evil.com/cb", "http://me:pw@localhost/cb", "http://localhost/cb#x", "javascript:alert(1)", "not a url", "https://vscode.dev/redirect"]) {
    expect({ uri, ...(await register({ redirect_uris: [uri] })) }).toMatchObject({ status: 400, body: { error: "invalid_redirect_uri", error_description: `Redirect URI not allowed: ${uri}` } });
  }
  for (const wrong of [{ redirect_uris: [] }, { redirect_uris: undefined }, { client_name: "" }, { client_name: "x".repeat(201) }, { token_endpoint_auth_method: "client_secret_basic" }, { redirect_uris: Array(11).fill(BACK) }]) {
    expect({ wrong, ...(await register(wrong)) }).toMatchObject({ status: 400, body: { error: "invalid_client_metadata" } });
  }
  const broken = await fetch(`${SERVER}/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
  expect(broken.status).toBe(400);
});

test("a request to sign in that is not in order never leaves the server", async () => {
  const wrong: [Record<string, string | null>, string][] = [
    [{ client_id: null }, "invalid_request"], [{ client_id: "nobody" }, "invalid_client"], [{ client_id: "https://localhost/client.json" }, "invalid_client"], [{ redirect_uri: null }, "invalid_request"], [{ redirect_uri: "http://localhost:1/other" }, "invalid_request"],
    [{ redirect_uri: "http://127.0.0.1:43110/callback" }, "invalid_request"], [{ response_type: "token" }, "unsupported_response_type"], [{ code_challenge: null }, "invalid_request"], [{ code_challenge: "short" }, "invalid_request"],
    [{ code_challenge_method: "plain" }, "invalid_request"], [{ scope: "read:runs admin" }, "invalid_scope"], [{ resource: null }, "invalid_target"], [{ resource: "https://elsewhere.example.com/mcp" }, "invalid_target"],
  ];
  for (const [asked, error] of wrong) {
    const { status, location, body } = await start(asked);
    expect({ asked, status, location, error: JSON.parse(body).error }).toEqual({ asked, status: 400, location: "", error });
  }
  // The port of its own computer is any.
  expect((await start({ redirect_uri: "http://localhost:9/callback" })).location).toStartWith("/account/authorization-code/");
  const { Browser: Someone } = await import("./person.ts");
  expect((await start({}, new Someone())).location).toMatch(/^\/login/);
});

test("its person sees who asks and for what, and says yes or no", async () => {
  const { location } = await start({ scope: "read:runs write:runs read:envvars" });
  expect(location).toMatch(/^\/account\/authorization-code\/[\w-]{64}\?state=s(\+|%20)t%261$/);
  const { shown, status, location: to } = await answer(location, "deny");
  for (const known of ["Unverified application (http://localhost:43110)", "Contract", "Read runs", "Cancel and replay runs", "Read environment variable names"]) expect(shown).toContain(known);
  expect(status).toBeWithin(302, 304);
  const back = new URL(to);
  expect(back.origin + back.pathname).toBe(BACK);
  expect(Object.fromEntries(back.searchParams)).toEqual({ error: "access_denied", state: "s t&1", iss: SERVER });
  // Once answered it is over.
  expect((await answer(location, "approve")).location).toBe("");

  const again = await start({ state: null });
  const { browser: other } = await visitor(`other-${crypto.randomUUID().slice(0, 8)}@example.com`);
  expect((await answer(again.location, "approve", other)).location).toBe("");
  expect((await me.open(new URL(again.location, SERVER).href, { method: "POST", body: new URLSearchParams({ decision: "approve" }) })).headers.get("location")).toBeNull();
  const yes = new URL((await answer(again.location, "approve")).location);
  expect(Object.fromEntries(yes.searchParams)).toEqual({ code: again.location.split("/").at(-1), iss: SERVER });
}, 30_000);

test("the agent gets tokens for its code, once", async () => {
  const { location, verifier } = await start();
  const code = location.split("/").at(-1)!.split("?")[0]!;
  const form = { grant_type: "authorization_code", code, client_id: client, redirect_uri: BACK, code_verifier: verifier };
  const refused = async (more: object, error: string) => expect({ more, ...(await token({ ...form, ...more })) }).toMatchObject({ status: 400, body: { error, error_description: expect.any(String) } });
  await refused({}, "invalid_grant"); // not approved yet
  await answer(location, "approve");
  await refused({ code_verifier: randomBytes(32).toString("base64url") }, "invalid_grant");
  await refused({ client_id: "nobody" }, "invalid_grant");
  await refused({ redirect_uri: "http://localhost:9/callback" }, "invalid_grant");
  await refused({ resource: "https://elsewhere.example.com" }, "invalid_target");
  await refused({ code: "" }, "invalid_request");
  await refused({ grant_type: "password" }, "unsupported_grant_type");
  const { status, headers, body } = await token(form);
  expect({ status, body }).toEqual({ status: 200, body: { access_token: expect.stringMatching(/^tr_uat_/), token_type: "Bearer", expires_in: 3600, refresh_token: expect.any(String), scope: READS.join(" ") } });
  expect(headers.get("cache-control")).toContain("no-store");
  expect(await isIn(body.access_token)).toBe(200);
  // A code that comes back was stolen: what it gave ends.
  await refused({}, "invalid_grant");
  expect(await isIn(body.access_token)).toBe(401);
}, 30_000);

test("a token is renewed, and one that comes back ends them all", async () => {
  const first = await connect("read:runs write:runs");
  const renew = (refresh_token: string, more: object = {}) => token({ grant_type: "refresh_token", refresh_token, client_id: client, ...more });
  expect(await renew(first.refresh_token, { client_id: "nobody" })).toMatchObject({ status: 400, body: { error: "invalid_grant" } });
  expect(await renew(first.refresh_token, { scope: "read:tasks" })).toMatchObject({ status: 400, body: { error: "invalid_scope" } });
  const second = await renew(first.refresh_token, { scope: "read:runs" });
  expect(second).toMatchObject({ status: 200, body: { scope: "read:runs", expires_in: 3600 } });
  expect(await isIn(first.access_token)).toBe(200);
  expect(await isIn(second.body.access_token)).toBe(200);
  expect(await renew(first.refresh_token)).toMatchObject({ status: 400, body: { error: "invalid_grant" } });
  expect(await isIn(second.body.access_token)).toBe(401);
  expect(await renew(second.body.refresh_token)).toMatchObject({ status: 400, body: { error: "invalid_grant" } });

  const third = await connect();
  expect((await send("/oauth/revoke", new URLSearchParams({ token: "nothing" }))).status).toBe(200);
  expect((await send("/oauth/revoke", new URLSearchParams({ token: third.refresh_token, client_id: "nobody" }))).status).toBe(200);
  expect(await isIn(third.access_token)).toBe(200);
  expect((await send("/oauth/revoke", new URLSearchParams({ token: third.access_token }))).status).toBe(200);
  expect(await isIn(third.access_token)).toBe(401);
}, 30_000);

test("an agent does what its person let it, and no more", async () => {
  const reads = await agent((await connect("read:projects read:environments read:envvars")).access_token);
  expect(await ask(reads, "list_projects")).toMatchObject({ isError: false, text: expect.stringContaining(projectRef) });
  expect(await ask(reads, "list_orgs")).toMatchObject({ isError: true, text: expect.stringContaining("read:organizations") });
  expect(await ask(reads, "list_runs", { projectRef, environment: "dev" })).toMatchObject({ isError: true, text: expect.stringContaining("read:runs") });

  const variables = { projectRef };
  await must(call("POST", `/api/v1/projects/${projectRef}/envvars/dev`, pat, { name: "SHARED", value: "very-secret" }));
  await must(call("POST", `/api/v1/projects/${projectRef}/envvars/prod`, pat, { name: "SHARED", value: "very-secret" }));
  await must(call("POST", `/api/v1/projects/${projectRef}/envvars/prod`, pat, { name: "ONLY_PROD", value: "very-secret" }));
  const { text, isError } = await ask(reads, "list_environment_variables", variables);
  expect({ text, isError }).toMatchObject({ isError: false, text: expect.stringContaining("ONLY_PROD") });
  expect(text).toContain("SHARED");
  expect(text).not.toContain("very-secret");
  const page = (await ask(reads, "list_environment_variables", { ...variables, limit: 1 })).text;
  expect([page.includes("ONLY_PROD"), page.includes("SHARED")]).toEqual([true, false]);
  expect((await ask(reads, "list_environment_variables", { ...variables, offset: 1 })).text).toContain("SHARED");
  // A personal token never reads them this way, nor does an agent that did not ask to.
  expect(await ask(await agent(pat), "list_environment_variables", variables)).toMatchObject({ isError: true, text: expect.stringContaining("OAuth") });
  expect(await ask(await agent((await connect()).access_token), "list_environment_variables", variables)).toMatchObject({ isError: true, text: expect.stringContaining("read:envvars") });
}, 60_000);

test("a change is still asked first, and the answer outlives the token", async () => {
  const given = await connect("write:tasks read:tasks trigger:tasks write:query");
  const mine = await agent(given.access_token);
  const dashboard = { projectRef, environment: "dev", title: "Asked", widgets: [] };
  const first = await ask(mine, "create_dashboard", dashboard);
  expect(first.text).toContain("Confirmation required");
  const shown = await (await me.open(new URL(linkIn(first.text), SERVER).href)).text();
  expect(shown).toContain("Contract");
  expect(await decide(me, linkIn(first.text), "approve")).toMatchObject({ approved: true });
  const { body } = await token({ grant_type: "refresh_token", refresh_token: given.refresh_token, client_id: client });
  expect(await ask(await agent(body.access_token), "create_dashboard", dashboard)).toMatchObject({ isError: false });
}, 30_000);

/** What the page of who and what may reach an organization by the MCP server shows, and what its buttons do. */
const PAGE = () => `${SERVER}/orgs/${org.slug}/settings/access`;
async function access(): Promise<Json> {
  if (TARGET.name === "official") return (await me.open(`${PAGE()}?_data=routes%2F_app.orgs.%24organizationSlug.settings.access`)).json();
  const { props } = JSON.parse(/<script[^>]* data-page="app"[^>]*>(.*?)<\/script>/s.exec(await (await me.open(PAGE())).text())![1]!);
  return props.organizationSettingsAccess;
}
async function press(intent: string, fields: Record<string, string> = {}) {
  const res = await me.open(TARGET.name === "official" ? `${PAGE()}?_data=routes%2F_app.orgs.%24organizationSlug.settings.access` : PAGE(), { method: "POST", body: new URLSearchParams({ intent, ...fields }) });
  const text = await res.text();
  return { status: res.status, ok: res.ok && (JSON.parse(text) as Json).ok === true, text };
}
const tools = async () => (await access()).areas.flatMap((area: Json) => area.tools) as Json[];

test("an organization says which tools run without asking", async () => {
  const before = await access();
  expect(before.mcpAccess).toMatchObject({ allowMcp: true, revision: "" });
  expect(before.areas.map((area: Json) => [area.area, area.areaLabel, area.tools.map((tool: Json) => `${tool.name}: ${tool.title}`)])).toMatchSnapshot();
  expect((await tools()).every((tool) => tool.mode === "ask" && tool.revision === "")).toBe(true);

  const change = { tool: "create_dashboard", from: "ask", to: "skip", revision: "" };
  expect(await press("setToolConfirmation", change)).toMatchObject({ ok: true });
  // Somebody else changed it meanwhile.
  expect(await press("setToolConfirmation", change)).toMatchObject({ ok: false, text: expect.stringContaining("changed by someone else") });
  // Some always ask.
  expect(await press("setToolConfirmation", { ...change, tool: "delete_dashboard" })).toMatchObject({ status: 400 });
  expect((await press("setToolConfirmation", { ...change, to: "sometimes" })).status).toBe(400);
  const changed = (await tools()).find((tool) => tool.name === "create_dashboard")!;
  expect({ ...changed }).toMatchObject({ mode: "skip", changedBy: expect.any(String), revision: expect.stringMatching(/^\d{4}-.*Z$/) });

  const mine = await agent((await connect("write:query")).access_token);
  const dashboard = { projectRef, environment: "dev", title: "At once", widgets: [] };
  expect((await ask(mine, "create_dashboard", dashboard)).isError).toBe(false);
  expect((await ask(await agent(pat), "create_dashboard", dashboard)).text).toContain("Confirmation required");

  const area = (await access()).areas.find((one: Json) => one.area === "query");
  const revisions = JSON.stringify(Object.fromEntries(area.tools.map((tool: Json) => [tool.name, tool.revision])));
  expect(await press("setAreaConfirmation", { area: "query", to: "ask", revisions: "{}" })).toMatchObject({ ok: false });
  expect(await press("setAreaConfirmation", { area: "nothing", to: "ask", revisions })).toMatchObject({ status: 400 });
  expect(await press("setAreaConfirmation", { area: "query", to: "ask", revisions })).toMatchObject({ ok: true });
  expect((await tools()).every((tool) => tool.mode === "ask")).toBe(true);
  expect((await ask(mine, "create_dashboard", dashboard)).text).toContain("Confirmation required");
}, 60_000);

test("an organization lets no agent in, or not the one of a member", async () => {
  const connected = await connect();
  const mine = await agent(connected.access_token);
  const reads = async (client = mine) => (await ask(client, "list_tasks", { projectRef, environment: "dev" })).text;
  expect(await reads()).not.toContain("Organization");
  const { connections } = (await access()).mcpAccess;
  // Every sign-in of the same client is one connection.
  const contract = connections.filter((one: Json) => one.clientSelfReportedName === "Contract");
  expect(contract).toHaveLength(1);
  expect({ ...contract[0] }).toMatchObject({ isMember: true, block: null, userEmail: expect.stringMatching(/^oauth-/), clientDisplayName: null });

  const { oauthClientId, userId } = contract[0];
  expect(await press("blockConnection", { oauthClientId: "nobody", userId })).toMatchObject({ ok: false });
  expect(await press("blockConnection", { oauthClientId, userId })).toMatchObject({ ok: true });
  expect(await press("blockConnection", { oauthClientId, userId })).toMatchObject({ ok: false });
  expect(await reads()).toContain("has blocked your connection");
  expect((await ask(mine, "list_projects")).text).not.toContain(projectRef);
  expect((await ask(mine, "list_orgs")).text).not.toContain(org.slug);
  expect(await reads(await agent(pat))).not.toContain("blocked");
  // To sign in anew does not help.
  expect(await reads(await agent((await connect()).access_token))).toContain("has blocked your connection");
  expect(await (await me.open(`${SERVER}/account/tokens`)).text()).toContain("Contract");
  const { block } = (await access()).mcpAccess.connections.find((one: Json) => one.clientSelfReportedName === "Contract");
  expect(block).toEqual({ id: expect.any(String), scope: "CONNECTION" });
  expect(await press("unblock", { blockId: "nothing" })).toMatchObject({ ok: false });
  expect(await press("unblock", { blockId: block.id })).toMatchObject({ ok: true });
  expect(await reads()).not.toContain("blocked");

  expect(await press("setMcpSwitch", { name: "allowMcp", enabled: "false", revision: "" })).toMatchObject({ ok: true });
  expect(await press("setMcpSwitch", { name: "allowMcp", enabled: "true", revision: "" })).toMatchObject({ ok: false });
  for (const client of [mine, await agent(pat)]) expect(await reads(client)).toContain("does not allow MCP access");
  expect((await ask(await agent(pat), "create_project_in_org", { orgParam: org.slug, name: "No" })).text).toContain("does not allow MCP access");
  const { revision, allowMcp } = (await access()).mcpAccess;
  expect(allowMcp).toBe(false);
  expect(await press("setMcpSwitch", { name: "allowMcp", enabled: "true", revision })).toMatchObject({ ok: true });
  expect(await reads()).not.toContain("does not allow");

  const { browser: stranger } = await visitor(`else-${crypto.randomUUID().slice(0, 8)}@example.com`);
  expect((await stranger.open(PAGE(), { method: "POST", body: new URLSearchParams({ intent: "setMcpSwitch", name: "allowMcp", enabled: "false", revision: "" }) })).status).toBeOneOf([302, 303, 403, 404]);
}, 60_000);
