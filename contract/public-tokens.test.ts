// Public tokens: what a browser holds. Each one opens only what its scopes say.
import { expect, test } from "bun:test";
import { generateJWT } from "@trigger.dev/core/v3/jwt";
import { account } from "./target.ts";

const a = account();
type Answer = { status: number; body: any };

async function call(method: string, path: string, token: string, body?: unknown): Promise<Answer> {
  const res = await fetch(new URL(path, a.url), {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text.startsWith("{") ? JSON.parse(text) : text };
}
const mint = (body: unknown, key = a.prodKey) => call("POST", "/api/v1/auth/public-tokens", key, body);
async function token(...scopes: string[]): Promise<string> {
  const { status, body } = await mint({ scopes });
  expect(status).toBe(200);
  return body.token;
}
async function trigger(options: object = {}, task = "echo"): Promise<string> {
  const { status, body } = await call("POST", `/api/v1/tasks/${task}/trigger`, a.prodKey, { payload: 1, options });
  expect(status).toBe(200);
  return body.id;
}
const missing = (permission: string) => ({
  status: 403,
  body: { error: `Unauthorized. Missing permission: ${permission}`, code: "unauthorized", param: "access_token", type: "authorization" },
});
const claims = (jwt: string) => JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString());

test("the server signs a token with the scopes asked for", async () => {
  const { body } = await mint({ scopes: ["read:runs:run_a"], expirationTime: "2h", oneTimeUse: true, realtime: { skipColumns: ["payload"] } });
  const made = claims(body.token);
  expect(made).toEqual({
    sub: expect.any(String),
    pub: true,
    scopes: ["read:runs:run_a"],
    otu: true,
    realtime: { skipColumns: ["payload"] },
    iss: "https://id.trigger.dev",
    aud: "https://api.trigger.dev",
    iat: expect.any(Number),
    exp: expect.any(Number),
  });
  expect(made.exp - made.iat).toBeWithin(7199, 7202);
  const plain = claims((await mint({ scopes: [] })).body.token);
  expect(Object.keys(plain).sort()).toEqual(["aud", "exp", "iat", "iss", "pub", "scopes", "sub"]);
  expect(plain.exp - plain.iat).toBeWithin(899, 902);
});

test("a time a token cannot end at is refused", async () => {
  const said = async (expirationTime: unknown) => {
    const { status, body } = await mint({ scopes: [], expirationTime });
    return [status, body.error];
  };
  const now = Math.floor(Date.now() / 1000);
  expect(await said("soon")).toEqual([400, "Invalid expiration time"]);
  expect(await said("5m ago")).toEqual([400, "Expiration time must be in the future"]);
  expect(await said(now - 1)).toEqual([400, "Expiration time must be in the future"]);
  expect(await said("31 days")).toEqual([400, "Expiration time cannot exceed 30 days"]);
  expect(await said(now + 60)).toEqual([200, undefined]);
  expect(await said("1.5 hours from now")).toEqual([200, undefined]);
});

test("only a secret key makes tokens, from a body with scopes", async () => {
  expect(await mint({})).toMatchObject({ status: 400, body: { error: "Invalid request body" } });
  expect(await mint("{")).toEqual({ status: 400, body: { error: "Invalid request body" } });
  expect((await mint({ scopes: [] }, await token("admin"))).status).toBe(401);
  expect((await mint({ scopes: [] }, "tr_prod_wrong")).status).toBe(401);
});

test("a scope that says nothing is refused, by its name", async () => {
  expect(await mint({ scopes: ["read:runs", "nothing", "read:runs: ", "admin"] })).toEqual({
    status: 403,
    body: { error: "Requested scopes exceed the API key's access", code: "scopes_exceed_key_access", deniedScopes: ["nothing", "read:runs: "] },
  });
});

test("a run opens by its id, its task, a tag, its batch or every run", async () => {
  const id = await trigger({ tags: ["user:1", "vip"] });
  const read = async (...scopes: string[]) => (await call("GET", `/api/v3/runs/${id}`, await token(...scopes))).status;
  for (const scope of [`read:runs:${id}`, "read:runs", "read:tasks:echo", "read:tags:user:1", "read:all", "*:runs", "admin"]) expect([scope, await read(scope)]).toEqual([scope, 200]);
  for (const scope of ["read:runs:run_other", "read:tasks:other", "read:tags:user", "write:runs", "read:batch", "admin:runs"]) expect([scope, await read(scope)]).toEqual([scope, 403]);
  expect(await read()).toBe(403);
  expect(await read("read:tags:other", "read:tags:vip")).toBe(200);
});

test("the refusal names what is missing, and an unknown run is not found", async () => {
  const none = await token();
  expect(await call("GET", `/api/v3/runs/${await trigger()}`, none)).toEqual(missing("read:runs or read:tasks"));
  expect(await call("GET", `/api/v3/runs/${await trigger({ tags: ["a", "b"] })}`, none)).toEqual(missing("read:runs or read:tasks or read:tags"));
  expect(await call("GET", "/api/v3/runs/run_nothing", none)).toMatchObject({ status: 404 });
});

test("a list opens for every task it is filtered by", async () => {
  const list = async (query: string, ...scopes: string[]) => call("GET", `/api/v1/runs${query}`, await token(...scopes));
  const two = "?filter%5BtaskIdentifier%5D=echo,other";
  expect((await list("", "read:runs")).status).toBe(200);
  expect((await list("", "read:tasks")).status).toBe(200);
  expect(await list("", "read:tasks:echo")).toEqual(missing("read:runs or read:tasks"));
  expect((await list("?filter%5BtaskIdentifier%5D=echo", "read:tasks:echo")).status).toBe(200);
  expect(await list(two, "read:tasks:echo")).toEqual(missing("(read:tasks) or read:runs or read:tasks"));
  expect((await list(two, "read:tasks:echo", "read:tasks:other")).status).toBe(200);
});

test("cancelling writes to the run; replaying also triggers its task", async () => {
  const id = await trigger();
  const send = async (what: string, ...scopes: string[]) => call("POST", what, await token(...scopes), {});
  expect(await send(`/api/v2/runs/${id}/cancel`, `read:runs:${id}`)).toEqual(missing("write:runs or write:tasks"));
  expect((await send(`/api/v2/runs/${id}/cancel`, `write:runs:${id}`)).status).toBe(200);
  expect(await send(`/api/v1/runs/${id}/replay`, "read:runs")).toEqual(missing("write:runs or write:tasks"));
  expect(await send(`/api/v1/runs/${id}/replay`, `write:runs:${id}`)).toEqual({ status: 403, body: { error: "Replaying this run needs permission to trigger the echo task" } });
  expect((await send(`/api/v1/runs/${id}/replay`, `write:runs:${id}`, "trigger:tasks:echo")).status).toBe(200);
});

test("a task runs with its own scope, once when the token is for one use", async () => {
  const run = (jwt: string, task: string) => call("POST", `/api/v1/tasks/${task}/trigger`, jwt, { payload: 1 });
  const jwt = await token("trigger:tasks:echo");
  expect((await run(jwt, "echo")).status).toBe(200);
  expect((await run(jwt, "echo")).status).toBe(200);
  expect(await run(jwt, "other")).toEqual(missing("trigger:tasks"));
  const once = (await mint({ scopes: ["trigger:tasks:echo"], oneTimeUse: true })).body.token;
  const [first, second] = [await run(once, "echo"), await run(once, "echo")];
  expect(first).toMatchObject({ status: 200 });
  expect(second).toEqual({ status: 422, body: { error: "Cannot trigger echo with a one-time use token as it has already been used." } });
  // Two at once: one of them runs.
  const again = (await mint({ scopes: ["trigger:tasks:echo"], oneTimeUse: true, expirationTime: "1h" })).body.token;
  expect((await Promise.all([run(again, "echo"), run(again, "echo")])).map((res) => res.status).sort()).toEqual([200, 422]);
});

test("a batch needs the scope of every task it names", async () => {
  const make = async (body: object, ...scopes: string[]) => call("POST", "/api/v3/batches", await token(...scopes), { runCount: 1, ...body });
  expect((await make({}, "batchTrigger:tasks")).status).toBe(202);
  expect((await make({}, "batchTrigger:batch")).status).toBe(202);
  expect(await make({}, "batchTrigger:tasks:echo")).toEqual(missing("batchTrigger:batch or batchTrigger:tasks"));
  expect((await make({ taskIdentifiers: ["echo"] }, "batchTrigger:tasks:echo")).status).toBe(202);
  expect(await make({ taskIdentifiers: ["echo", "other"] }, "batchTrigger:tasks:echo")).toEqual(missing("(batchTrigger:tasks) or batchTrigger:batch or batchTrigger:tasks"));
});

test("the items of a batch need it too, one by one", async () => {
  const send = async (items: object[], ...scopes: string[]) => {
    const { body } = await call("POST", "/api/v3/batches", a.prodKey, { runCount: 2 });
    const res = await fetch(new URL(`/api/v3/batches/${body.id}/items`, a.url), {
      method: "POST",
      headers: { authorization: `Bearer ${await token(...scopes)}`, "content-type": "application/x-ndjson" },
      body: items.map((item) => `${JSON.stringify(item)}\n`).join(""),
    });
    return { status: res.status, body: (await res.json()) as any, id: body.id as string };
  };
  const [one, two] = [{ index: 0, task: "echo" }, { index: 1, task: "other" }];
  expect(await send([one], "batchTrigger:tasks:echo")).toMatchObject({ status: 200, body: { itemsAccepted: 1 } });
  expect(await send([one], "read:runs")).toMatchObject({ status: 403, body: { error: "Unauthorized" } });
  expect(await send([one, two], "batchTrigger:tasks:echo")).toMatchObject({ status: 403, body: { error: "Unauthorized" } });
  expect(await send([one, two], "batchTrigger:tasks")).toMatchObject({ status: 200, body: { itemsAccepted: 2 } });
  const mine = await send([one, { ...one, index: 1 }], "batchTrigger:tasks:echo");
  const read = async (...scopes: string[]) => call("GET", `/api/v2/batches/${mine.id}`, await token(...scopes));
  expect((await read(`read:batch:${mine.id}`)).status).toBe(200);
  expect((await read("read:runs")).status).toBe(200);
  expect(await read("read:batch:batch_other")).toEqual(missing("read:batch or read:runs"));
});

test("a waitpoint token completes with its own scope", async () => {
  const { body } = await call("POST", "/api/v1/waitpoints/tokens", a.prodKey, {});
  const complete = async (scope: string) => call("POST", `/api/v1/waitpoints/tokens/${body.id}/complete`, await token(scope), { data: 1 });
  expect(await complete("write:waitpoints:waitpoint_other")).toEqual(missing("write:waitpoints"));
  expect((await complete(`write:waitpoints:${body.id}`)).status).toBe(200);
});

test("what a secret key opens alone stays shut, even to admin", async () => {
  const admin = await token("admin");
  const id = await trigger();
  const refused = { status: 401, body: { error: expect.any(String) } };
  expect(await call("GET", "/api/v1/schedules", admin)).toMatchObject(refused);
  expect(await call("POST", `/api/v1/runs/${id}/tags`, admin, { tags: "x" })).toMatchObject(refused);
  expect(await call("GET", `/api/v1/runs/${id}/result`, admin)).toMatchObject(refused);
  expect(await call("GET", `/api/v1/projects/${a.projectRef}/envvars`, admin)).toMatchObject(refused);
  expect((await call("GET", "/api/v1/deployments", admin)).status).toBe(200);
});

test("the token of a trigger's answer reads its run and no other", async () => {
  const res = await fetch(new URL("/api/v1/tasks/echo/trigger", a.url), { method: "POST", headers: { authorization: `Bearer ${a.prodKey}`, "content-type": "application/json" }, body: "{}" });
  const { id } = (await res.json()) as { id: string };
  const jwt = res.headers.get("x-trigger-jwt") ?? "";
  expect((await call("GET", `/api/v3/runs/${id}`, jwt)).status).toBe(200);
  expect((await call("GET", `/api/v3/runs/${await trigger()}`, jwt)).status).toBe(403);
});

test("a token signed with the secret key itself works, as older clients make them", async () => {
  const id = await trigger();
  const base = (await call("POST", "/api/v1/auth/jwt/claims", a.prodKey)).body;
  const sign = (secretKey: string, more: object = {}, expirationTime: string | number = "5m") => generateJWT({ secretKey, payload: { ...base, scopes: [`read:runs:${id}`], ...more }, expirationTime });
  const read = async (jwt: string) => call("GET", `/api/v3/runs/${id}`, jwt);
  const wrong = { status: 401, body: { error: "Public Access Token is invalid" } };
  expect((await read(await sign(a.prodKey))).status).toBe(200);
  expect((await read(await sign(a.prodKey, { scopes: ["nothing", "read:runs:", "read:tasks:echo"] }))).status).toBe(200);
  expect((await read(await sign(a.prodKey, { scopes: ["nothing", "read:runs:", "read"] }))).status).toBe(403);
  expect((await read(await sign(a.prodKey, { scopes: "admin" }))).status).toBe(403);
  expect(await read(await sign(a.devKey))).toEqual(wrong);
  expect(await read(await sign(a.prodKey, {}, 1))).toEqual(wrong);
  const good = await sign(a.prodKey);
  expect(await read(`${good.slice(0, -4)}AAAA`)).toEqual(wrong);
  expect(await read(await sign(a.prodKey, { sub: "env_nothing" }))).toEqual({ status: 401, body: { error: "Invalid Public Access Token" } });
});

test("the key of a dev session works for its runs and nothing else", async () => {
  const { apiKey } = (await call("POST", `/api/v1/projects/${a.projectRef}/dev-worker-session`, a.pat)).body;
  const says = async (method: string, path: string, body?: unknown) => {
    const { status, body: answer } = await call(method, path, apiKey, body);
    return [status, answer.error];
  };
  const project = `/api/v1/projects/${a.projectRef}`;
  const shut = [403, "Unauthorized"];
  const lacks = (permission: string) => [403, `Unauthorized. Missing permission: ${permission}`];
  expect(await says("GET", `${project}/envvars`)).toEqual([200, undefined]);
  expect(await says("GET", `${project}/envvars/dev/NOTHING`)).toEqual([404, "Environment variable not found"]);
  expect((await call("GET", `${project}/dev`, apiKey)).status).toBe(200);
  expect(await says("POST", `${project}/envvars/dev`, { name: "A", value: "1" })).toEqual(shut);
  expect(await says("DELETE", `${project}/envvars/dev/A`)).toEqual(shut);
  expect(await says("GET", "/api/v1/schedules")).toEqual(shut);
  expect(await says("GET", "/api/v1/runs/run_x/result")).toEqual(shut);
  expect(await says("GET", "/api/v1/deployments/deployment_x")).toEqual(shut);
  expect(await says("GET", "/api/v1/deployments")).toEqual(lacks("read:deployments"));
  expect(await says("GET", "/api/v1/runs")).toEqual(lacks("read:runs or read:tasks"));
  expect(await says("GET", "/api/v1/queues/x")).toEqual(lacks("read:queues"));
  expect(await says("POST", "/api/v1/tasks/echo/trigger", {})).toEqual(lacks("trigger:tasks"));
  expect(await says("POST", "/api/v1/waitpoints/tokens", {})).toEqual(lacks("write:waitpoints"));
  expect(await says("PUT", "/api/v1/runs/run_x/metadata", { metadata: {} })).toEqual(lacks("write:runs"));
  expect(await says("POST", "/api/v1/auth/jwt/claims", {})).toEqual([401, "This endpoint does not support restricted API keys. Use an API key with full environment access."]);
  expect((await mint({ scopes: ["read:envvars", "read:runs"] }, apiKey)).body.deniedScopes).toEqual(["read:runs"]);
  expect((await mint({ scopes: ["read:envvars"] }, apiKey)).status).toBe(200);
});

test("the key of a deploy makes deployments and reads variables, and starts no run", async () => {
  const { apiKey } = (await call("POST", `/api/v1/projects/${a.projectRef}/prod/deploy-key`, a.pat)).body;
  const says = async (method: string, path: string, body?: unknown) => {
    const { status, body: answer } = await call(method, path, apiKey, body);
    return [status, answer.error];
  };
  const project = `/api/v1/projects/${a.projectRef}`;
  const lacks = (permission: string) => [403, `Unauthorized. Missing permission: ${permission}`];
  expect(await says("GET", "/api/v1/deployments")).toEqual([200, undefined]);
  expect(await says("GET", "/api/v1/deployments/deployment_x")).toEqual([404, "Deployment not found"]);
  expect(await says("GET", `${project}/envvars`)).toEqual([200, undefined]);
  expect(await says("DELETE", `${project}/envvars/prod/NOTHING`)).toEqual([404, "Environment variable not found"]);
  expect(await says("GET", "/engine/v1/dev/config")).toEqual(lacks("write:devWorkers"));
  expect(await says("POST", "/api/v1/tasks/echo/trigger", {})).toEqual(lacks("trigger:tasks"));
  expect(await says("GET", "/api/v1/runs")).toEqual(lacks("read:runs or read:tasks"));
  expect(await says("GET", "/api/v1/schedules")).toEqual([403, "Unauthorized"]);
});
