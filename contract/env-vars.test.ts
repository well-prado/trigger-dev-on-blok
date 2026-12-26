// Environment variables, through the calls of the dashboard, the SDK and the CLI.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { account } from "./target.ts";

const a = account();
const base = `/api/v1/projects/${a.projectRef}/envvars`;

async function call(method: string, path: string, body?: unknown, token = a.prodKey) {
  const res = await fetch(new URL(base + path, a.url), {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

/** Leaves both environments without variables, so every test starts from the same place. */
async function clear() {
  for (const stage of ["dev", "prod"]) {
    const { body } = await call("GET", `/${stage}`, undefined, a.pat);
    for (const { name } of body) await call("DELETE", `/${stage}/${encodeURIComponent(name)}`, undefined, a.pat);
  }
}
beforeAll(clear);
afterAll(clear);

const ok = { status: 200, body: { success: true } };
const everywhere = { runs: true, builds: true };
const missing = { status: 404, body: { error: "Environment variable not found" } };

test("a value can be saved, replaced and read by the key or by a person", async () => {
  expect(await call("POST", "/prod", { name: "A", value: "1" })).toEqual(ok);
  expect(await call("POST", "/prod", { name: "A", value: "ação = 2" })).toEqual(ok);
  const shown = { name: "A", value: "ação = 2", isSecret: false, availability: everywhere };
  expect(await call("GET", "/prod/A")).toEqual({ status: 200, body: shown });
  expect(await call("GET", "/prod", undefined, a.pat)).toEqual({ status: 200, body: [shown] });
  expect(await call("GET", "/dev", undefined, a.pat)).toEqual({ status: 200, body: [] });
  expect(await call("GET", "/prod/NOPE")).toEqual(missing);
});

test("a secret value is never shown again, and stays secret when it changes", async () => {
  expect(await call("POST", "/prod", { name: "S", value: "one", isSecret: true })).toEqual(ok);
  expect(await call("PUT", "/prod/S", { value: "two" })).toEqual(ok);
  expect(await call("GET", "/prod/S")).toEqual({ status: 200, body: { name: "S", value: "<redacted>", isSecret: true, availability: everywhere } });
});

test("createOnly refuses a name that is set", async () => {
  const error = "Environment variable A already has a value in this environment.";
  expect(await call("POST", "/prod", { name: "A", value: "9", createOnly: true })).toMatchObject({ status: 409, body: { error } });
});

test("names and values that cannot be saved are refused", async () => {
  const none = "You must set at least one valid variable.";
  expect(await call("POST", "/prod", { name: "", value: "x" })).toEqual({ status: 400, body: { error: none } });
  expect(await call("POST", "/prod", { name: "E", value: "" })).toEqual({ status: 400, body: { error: none } });
  expect(await call("POST", "/prod", { name: "TRIGGER_SECRET_KEY", value: "x" })).toEqual({
    status: 400,
    body: { error: `${none} All the variables submitted are not allowed.` },
  });
  expect(await call("POST", "/prod", { name: "x".repeat(257), value: "x" })).toMatchObject({ status: 400, body: { error: "Key must be 256 characters or fewer." } });
  expect(await call("PUT", "/prod/A", { value: "" })).toEqual({ status: 400, body: { error: "Environment variable values can't be empty." } });
  expect(await call("PUT", "/prod/NOPE", { value: "x" })).toEqual(missing);
});

test("a body of the wrong shape is refused", async () => {
  expect(await call("POST", "/prod", { value: "x" })).toMatchObject({ status: 400, body: { error: "Invalid request body" } });
  expect(await call("PUT", "/prod/A", {})).toMatchObject({ status: 400, body: { error: "Invalid request body" } });
  expect(await call("POST", "/prod/import", {})).toEqual({ status: 400, body: { error: "Invalid body" } });
});

test("a value says whether runs, builds or both read it", async () => {
  expect(await call("POST", "/prod", { name: "R", value: "x", availability: { runs: true, builds: false } })).toEqual(ok);
  expect((await call("GET", "/prod/R")).body.availability).toEqual({ runs: true, builds: false });
  const nowhere = { status: 400, body: { error: "A value must be available in runs, in builds or in both." } };
  expect(await call("POST", "/prod", { name: "N", value: "x", availability: { runs: false, builds: false } })).toMatchObject(nowhere);
});

test("a variable of the project can get a value in another environment, and lose it there", async () => {
  expect(await call("PUT", "/dev/A", { value: "dev" }, a.pat)).toEqual(ok);
  expect((await call("GET", "/dev", undefined, a.pat)).body).toEqual([{ name: "A", value: "dev", isSecret: false, availability: { runs: true, builds: false } }]);
  expect(await call("DELETE", "/dev/A", undefined, a.pat)).toEqual(ok);
  expect(await call("DELETE", "/dev/A", undefined, a.pat)).toEqual({ status: 404, body: { error: "Environment variable value not found" } });
  expect(await call("DELETE", "/dev/NOPE", undefined, a.pat)).toEqual(missing);
});

test("an import is all or nothing, unless it may override", async () => {
  const refused = "Some of the variables are already set for these environments. Set override to true to override them.";
  expect(await call("POST", "/prod/import", { variables: { A: "3", B: "1" } })).toMatchObject({ status: 400, body: { error: refused } });
  expect(await call("GET", "/prod/B")).toEqual(missing);
  expect(await call("POST", "/prod/import", { variables: { A: "3", B: "1", S: "three" }, override: true })).toEqual(ok);
  expect((await call("GET", "/prod")).body.map((v: { name: string; value: string }) => [v.name, v.value]).sort()).toEqual([["A", "3"], ["B", "1"], ["R", "x"], ["S", "<redacted>"]]);
});

test("a run starts with every value and the platform's own", async () => {
  const { status, body } = await call("GET", "");
  expect(status).toBe(200);
  expect(body.allowEmptyEnvironmentVariableValues).toBe(false);
  expect(body.variables).toEqual({
    A: "3",
    B: "1",
    R: "x",
    S: "three",
    TRIGGER_API_URL: a.url,
    TRIGGER_DASHBOARD_URL: a.url,
    TRIGGER_STREAM_URL: a.url,
    TRIGGER_SECRET_KEY: a.prodKey,
    TRIGGER_ORG_ID: expect.any(String),
    TRIGGER_REALTIME_STREAM_VERSION: "v1",
    TRIGGER_RUNTIME_WAIT_THRESHOLD_IN_MS: "30000",
    TRIGGER_WAIT_UNTIL_TIMEOUT_MS: "600000",
    TRIGGER_OTEL_SPAN_ATTRIBUTE_COUNT_LIMIT: "1024",
    TRIGGER_OTEL_LOG_ATTRIBUTE_COUNT_LIMIT: "1024",
    TRIGGER_OTEL_SPAN_ATTRIBUTE_VALUE_LENGTH_LIMIT: "131072",
    TRIGGER_OTEL_LOG_ATTRIBUTE_VALUE_LENGTH_LIMIT: "131072",
    TRIGGER_OTEL_SPAN_EVENT_COUNT_LIMIT: "10",
    TRIGGER_OTEL_LINK_COUNT_LIMIT: "2",
    TRIGGER_OTEL_ATTRIBUTE_PER_LINK_COUNT_LIMIT: "10",
    TRIGGER_OTEL_ATTRIBUTE_PER_EVENT_COUNT_LIMIT: "10",
  });
});

test("a development run also gets where its traces go", async () => {
  const { variables } = (await call("GET", "", undefined, a.devKey)).body;
  expect(variables).toMatchObject({ OTEL_EXPORTER_OTLP_ENDPOINT: `${a.url}/otel`, TRIGGER_OTEL_EXPORTER_OTLP_ENDPOINT: `${a.url}/otel` });
  // The CLI already holds the key, so it is not sent.
  expect(variables.TRIGGER_SECRET_KEY).toBeUndefined();
  expect(variables.TRIGGER_ORG_ID).toBeUndefined();
  expect(variables.A).toBeUndefined();
});

test("only the project's own callers reach it", async () => {
  expect((await call("GET", "/prod", undefined, "tr_prod_nope")).status).toBe(401);
  expect((await call("GET", "", undefined, a.pat)).status).toBe(401);
  expect(await call("GET", "/nope", undefined, a.pat)).toEqual({ status: 404, body: { error: "Environment not found" } });
});
