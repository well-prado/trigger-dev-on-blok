// The report of an environment's health: what it concludes, and how it is written.
import { expect, test } from "bun:test";
import { auth } from "@trigger.dev/sdk";
import { account } from "./target.ts";
import { startWorker, until } from "./worker.ts";

const a = account();
type Asked = { status: number; type: string; text: string };
async function ask(key: string, path: string): Promise<Asked> {
  const res = await fetch(new URL(`/api/v1/reports/${path}`, a.url), { headers: { authorization: `Bearer ${key}` } });
  return { status: res.status, type: res.headers.get("content-type")!, text: await res.text() };
}
/** Times, their units and depths are of the moment; what is told of them is not. */
const masked = (text: string) => text.replace(/\d+(\.\d+)?(ms\b|s\b|m\b)?/g, "#").replace(/[▁▂▃▄▅▆▇█]+/g, "~");
const shape = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(shape) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, /^(series|running)/i.test(key) ? key : shape(one)])) : typeof value === "number" ? "number" : typeof value === "string" ? masked(value) : value;

let made: ReturnType<typeof make> | undefined;
/** Two of three runs failed, one goes on and one waits for it. */
async function make() {
  const w = await startWorker([{ id: "work", queue: { name: "busy", concurrencyLimit: 1 }, retry: { maxAttempts: 1 } }]);
  const ids: string[] = [];
  for (let i = 0; i < 5; i++) ids.push(await w.trigger("work"));
  for (const [i, id] of ids.slice(0, 3).entries()) {
    const { snapshot } = await w.begin(id);
    await (i === 0 ? w.done(id, snapshot) : w.end(id, snapshot, { ok: false, error: { type: "BUILT_IN_ERROR", name: "Error", message: "no", stackTrace: "Error: no" } }));
  }
  await w.begin(ids[3]!);
  await until(async () => (await w.call("POST", "/api/v1/query", { query: "SELECT sum(wait_ms_count) AS n, (SELECT count() FROM runs WHERE is_finished) AS ended FROM env_metrics" })).body, (body) => body.results?.[0]?.n >= 4 && body.results[0].ended === 3, 60_000);
  return w;
}

test("an environment where nothing happened", async () => {
  const w = await startWorker([]);
  const { status, type, text } = await ask(w.key, "health");
  expect([status, type, masked(text)]).toMatchSnapshot();
  expect(shape(JSON.parse((await ask(w.key, "health?format=json")).text))).toMatchSnapshot();
}, 60_000);

test("an environment where runs fail and wait, in each format", async () => {
  const w = await (made ??= make());
  const json = await ask(w.key, "health?format=json&period=1h");
  expect([json.status, json.type]).toEqual([200, expect.stringContaining("application/json")]);
  expect(shape(JSON.parse(json.text))).toMatchSnapshot();
  for (const format of ["markdown", "ansi"]) {
    const { status, type, text } = await ask(w.key, `health?period=1h&format=${format}`);
    expect([status, type, masked(text)]).toMatchSnapshot();
  }
}, 120_000);

test("what it refuses", async () => {
  const w = await (made ??= make());
  for (const path of ["nothing", "toString", "health?period=1y", "health?period=30s", "health?period=100d", "health?period=0h", "health?format=xml"]) {
    const { status, text } = await ask(w.key, path);
    expect([path, status, JSON.parse(text)]).toMatchSnapshot();
  }
  expect((await ask("tr_dev_wrong", "health")).status).toBe(401);
}, 120_000);

test("a public token reads it when it opens every table of it", async () => {
  const w = await (made ??= make());
  auth.configure({ accessToken: w.key, baseURL: a.url });
  const token = (query: true | string[]) => auth.createPublicToken({ scopes: { read: { query } } as any });
  const said: unknown[] = [];
  for (const scope of [true, ["runs"], ["runs", "env_metrics", "concurrency_metrics"]] as const) said.push([scope, (await ask(await token(scope as any), "health")).status]);
  said.push(["another", (await ask(await auth.createPublicToken({ scopes: { read: { runs: true } } }), "health")).status]);
  expect(said).toMatchSnapshot();
}, 120_000);

test("the official CLI prints it", async () => {
  const w = await (made ??= make());
  const cli = Bun.spawn(["node", new URL("node_modules/trigger.dev/dist/esm/index.js", import.meta.url).pathname, "report", "health", "-e", "dev", "-p", w.projectRef, "--skip-telemetry"], {
    cwd: new URL("example", import.meta.url).pathname, env: { ...process.env, TRIGGER_ACCESS_TOKEN: a.pat, TRIGGER_API_URL: a.url, NO_COLOR: "1" }, stdout: "pipe", stderr: "pipe",
  });
  const [out, err] = await Promise.all([new Response(cli.stdout).text(), new Response(cli.stderr).text()]);
  expect([await cli.exited, err.trim(), masked(out)]).toMatchSnapshot();
}, 120_000);
