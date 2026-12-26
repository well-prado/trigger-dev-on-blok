// Accounts, projects, environments and their keys, as the CLI and the API see them.
import { describe, expect, test } from "bun:test";
import { account } from "./target.ts";

const a = account();

async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(new URL(path, a.url), {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const TIME = expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
const organization = { id: expect.any(String), title: expect.any(String), slug: a.org, createdAt: TIME };
const project = {
  id: expect.any(String),
  externalRef: a.projectRef,
  name: expect.any(String),
  slug: expect.any(String),
  createdAt: TIME,
  defaultRegion: null,
  organization,
};

describe("organizations", () => {
  test("a personal token lists its own", async () => {
    expect(await call("GET", "/api/v1/orgs", a.pat)).toEqual({ status: 200, body: [organization] });
  });

  test("a title must have 3 characters", async () => {
    expect((await call("POST", "/api/v1/orgs", a.pat, { title: "ab" })).status).toBe(400);
    expect((await call("POST", "/api/v1/orgs", a.pat, {})).status).toBe(400);
  });

  test("a body that is not JSON is refused", async () => {
    expect(await call("POST", "/api/v1/orgs", a.pat, "{")).toEqual({ status: 400, body: { error: "Invalid JSON" } });
  });
});

describe("projects", () => {
  test("a personal token lists them, all or of one organization", async () => {
    expect(await call("GET", "/api/v1/projects", a.pat)).toEqual({ status: 200, body: [project] });
    expect(await call("GET", `/api/v1/orgs/${a.org}/projects`, a.pat)).toEqual({ status: 200, body: [project] });
    expect(await call("GET", "/api/v1/orgs/nope/projects", a.pat)).toEqual({ status: 200, body: [] });
  });

  test("one is read by its ref", async () => {
    const one = await call("GET", `/api/v1/projects/${a.projectRef}`, a.pat);
    expect(one).toEqual({ status: 200, body: { ...project, defaultRuntime: "node-24" } });
  });

  test("a name is required, and the organization must be the caller's", async () => {
    expect((await call("POST", `/api/v1/orgs/${a.org}/projects`, a.pat, { name: "" })).status).toBe(400);
    const res = await call("POST", "/api/v1/orgs/nope/projects", a.pat, { name: "x" });
    expect(res).toEqual({ status: 404, body: { error: "Organization not found" } });
  });
});

describe("environments", () => {
  test("a project starts with development, staging, preview and production", async () => {
    const { status, body } = await call("GET", `/api/v1/projects/${a.projectRef}/environments`, a.pat);
    expect(status).toBe(200);
    expect(body.map((e: { slug: string; type: string; isBranchableEnvironment: boolean }) => [e.slug, e.type, e.isBranchableEnvironment])).toEqual([
      ["dev", "DEVELOPMENT", true],
      ["stg", "STAGING", false],
      ["preview", "PREVIEW", true],
      ["prod", "PRODUCTION", false],
    ]);
    expect(body[0]).toEqual({ id: expect.any(String), slug: "dev", type: "DEVELOPMENT", isBranchableEnvironment: true, branchName: null, paused: false });
  });

  test.each([
    ["dev", "tr_dev_"],
    ["staging", "tr_stg_"],
    ["preview", "tr_preview_"],
    ["prod", "tr_prod_"],
  ])("%s has a secret key that starts with %s", async (env, prefix) => {
    const { status, body } = await call("GET", `/api/v1/projects/${a.projectRef}/${env}`, a.pat);
    expect(status).toBe(200);
    expect(body).toEqual({
      apiKey: expect.stringMatching(new RegExp(`^${prefix}[0-9A-Za-z]{24}$`)),
      name: expect.any(String),
      apiUrl: a.url,
      projectId: expect.any(String),
      defaultRuntime: "node-24",
    });
  });

  test("a secret key only ever gets itself back", async () => {
    const { body } = await call("GET", `/api/v1/projects/${a.projectRef}/prod`, a.devKey);
    expect(body.apiKey).toBe(a.devKey);
  });

  test("an unknown stage or project is refused", async () => {
    expect(await call("GET", `/api/v1/projects/${a.projectRef}/banana`, a.pat)).toEqual({ status: 400, body: { error: "Invalid Params" } });
    expect(await call("GET", "/api/v1/projects/proj_nope/dev", a.pat)).toEqual({ status: 404, body: { error: "Project not found" } });
  });
});

describe("who is calling", () => {
  test("whoami names the person, and a project they can open", async () => {
    const me = { userId: expect.any(String), email: expect.stringContaining("@example.com"), dashboardUrl: a.url };
    expect(await call("GET", "/api/v2/whoami", a.pat)).toEqual({ status: 200, body: me });
    expect(await call("GET", "/api/v2/whoami?projectRef=proj_nope", a.pat)).toEqual({ status: 200, body: me });
    expect(await call("GET", `/api/v2/whoami?projectRef=${a.projectRef}`, a.pat)).toEqual({
      status: 200,
      body: { ...me, project: { name: expect.any(String), orgTitle: expect.any(String), url: expect.stringMatching(new RegExp(`^${a.url}/orgs/${a.org}/projects/`)) } },
    });
  });

  test("no token, a wrong token and a token of another kind are refused", async () => {
    expect((await call("GET", "/api/v1/orgs")).status).toBe(401);
    expect((await call("GET", "/api/v1/orgs", `tr_pat_${"a".repeat(40)}`)).status).toBe(401);
    expect(await call("GET", "/api/v1/orgs", a.devKey)).toEqual({ status: 401, body: { error: "Invalid or Missing PAT" } });
  });
});

describe("CLI login", () => {
  const challenge = { codeChallenge: "a".repeat(43), codeChallengeMethod: "S256" };

  test("a login says where to approve it and how the code comes back", async () => {
    const pasted = await call("POST", "/api/v1/authorization-code", undefined, challenge);
    expect(pasted).toEqual({
      status: 200,
      body: { authorizationCode: expect.stringMatching(/^[\w-]{64}$/), url: `${a.url}/account/authorization-code/${pasted.body.authorizationCode}`, approval: "paste" },
    });
    const callback = await call("POST", "/api/v1/authorization-code", undefined, { ...challenge, callbackPort: 40123 });
    expect(callback.body.approval).toBe("callback");
  });

  test("there is no token before someone approves", async () => {
    const { body } = await call("POST", "/api/v1/authorization-code", undefined, challenge);
    expect(await call("POST", "/api/v1/token", undefined, { authorizationCode: body.authorizationCode })).toEqual({ status: 200, body: { token: null } });
  });

  test("an unknown code and a malformed login are refused", async () => {
    expect(await call("POST", "/api/v1/token", undefined, { authorizationCode: "nope" })).toEqual({
      status: 400,
      body: { error: "Invalid authorization code, or code expired" },
    });
    expect((await call("POST", "/api/v1/token", undefined, {})).status).toBe(422);
    expect((await call("POST", "/api/v1/authorization-code", undefined, { ...challenge, codeChallenge: "x" })).status).toBe(422);
  });
});
