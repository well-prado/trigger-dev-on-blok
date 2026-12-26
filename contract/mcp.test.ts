// The MCP server of the official CLI, as an agent starts it: every tool it offers, asked of the server under test.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { deployer } from "./deployer.ts";
import { account, TARGET } from "./target.ts";
import { startWorker, until } from "./worker.ts";

const open: Client[] = [];
afterAll(() => Promise.all(open.map((client) => client.close())));

async function agent(projectRef: string, pat: string) {
  const client = new Client({ name: "contract", version: "1.0.0" });
  const home = mkdtempSync(join(tmpdir(), "mcp-"));
  await client.connect(
    new StdioClientTransport({
      command: "node",
      args: [join(import.meta.dir, "node_modules/trigger.dev/dist/esm/index.js"), "mcp", "--skip-telemetry", "--project-ref", projectRef],
      cwd: home,
      env: { ...(process.env as Record<string, string>), HOME: home, XDG_CONFIG_HOME: home, TRIGGER_ACCESS_TOKEN: pat, TRIGGER_API_URL: TARGET.url, TRIGGER_PROJECT_REF: projectRef, CI: "1" },
      stderr: "ignore",
    }),
  );
  open.push(client);
  const raw = async (name: string, args: object = {}) => {
    const { content, isError } = (await client.callTool({ name, arguments: args as Record<string, unknown> })) as { content: { type: string; text?: string }[]; isError?: boolean };
    return (isError ? "ERROR " : "") + content.map((part) => part.text ?? part.type).join("\n---\n");
  };
  return { client, raw, ask: async (name: string, args?: object) => plain(await raw(name, args)) };
}

/** What a tool wrote, without the ids, times and random names that differ from one server or run to the next. */
const plain = (text: string) =>
  text
    .replace(/ boundary="[0-9a-f]+"/g, "")
    .replace(/https?:\/\/[\w.]+:\d+/g, "<url>")
    .replace(/\b(run|proj|session|dashboard)_[A-Za-z0-9]{12,}/g, "$1_<id>")
    .replace(/\bv\d{8}\./g, "v<day>.")
    .replace(/region:\S+/g, "region:<id>")
    .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "<uuid>")
    .replace(/(workers?|deployer)-[0-9a-f]{8}-[\w-]{4}/gi, "$1-<slug>")
    .replace(/(Workers?|Deployer) [0-9a-f]{8}/g, "$1 <name>")
    .replace(/\bcm[a-z0-9]{23}\b/g, "<uuid>")
    .replace(/\[[0-9a-f]{16}\]|\b[0-9a-f]{16}\b/g, "<span>")
    .replace(/\b[0-9a-f]{32}\b/g, "<trace>")
    .replace(/`[A-Za-z0-9]{8}` \|/g, "`<widget>` |")
    .replace(/- [a-z0-9]{8} \| v/g, "- <code> | v")
    .replace(/\d{4}-\d\d-\d\d[T ][\d:.]+Z?/g, "<time>")
    .replace(/\b20\d{6}\.(\d+)/g, "<day>.$1")
    .replace(/\b\d+(\.\d+)?m?s\b/g, "<while>");

const greeting = { id: "greeting", filePath: "src/p.ts", exportName: "greeting", content: "Hello {{name}}", model: "gpt-1" };
/** Every answer in the order it was asked. */
async function record(ask: (name: string, args?: object) => Promise<string>, calls: [string, object?][]) {
  const said: Record<string, string> = {};
  for (const [name, args] of calls) said[`${name} ${JSON.stringify(args ?? {}).replace(/(run|proj|dashboard)_\w{12,}/g, "$1_<id>")}`] = await ask(name, args);
  return said;
}

test("it offers its tools and says who and where the caller is", async () => {
  const w = await startWorker([]);
  const task = { id: "one", payloadSchema: { enum: ["a", "b"], type: "string" } };
  await w.register([task, { id: "talk", triggerSource: "agent" }], "a", { prompts: [greeting] });
  const { client, ask, raw } = await agent(w.projectRef, account().pat);
  expect((await client.listTools()).tools.length).toBe(54);
  expect(await raw("whoami")).toContain(`API URL:** ${TARGET.url}`);
  expect(await raw("list_orgs")).toContain(`(slug=${account().org})`);
  expect(
    await record(ask, [
      ["list_projects", { search: w.projectRef }], ["get_current_worker"], ["get_task_schema", { taskSlug: "one" }], ["get_task_schema", { taskSlug: "no" }], ["list_agents"], ["list_deploys", { environment: "prod" }],
      ["get_query_schema", { table: "runs" }], ["get_query_schema", { table: "metrics" }], ["list_dashboards"], ["get_run_details", { runId: "run_nothing" }],
    ].map(([name, args]) => [name as string, args as object])),
  ).toMatchSnapshot();
}, 60_000);

test("it starts, reads, repeats and cancels runs", async () => {
  const w = await startWorker([{ id: "one" }]);
  const { ask, raw } = await agent(w.projectRef, account().pat);
  const made = await raw("trigger_task", { taskId: "one", payload: { a: 1 }, options: { tags: ["x"] } });
  expect(plain(made)).toMatchSnapshot();
  const runId = made.match(/run_\w+/)![0];
  const { snapshot } = await w.begin(runId);
  await w.done(runId, snapshot, { b: 2 });
  expect(await ask("wait_for_run_to_complete", { runId, timeoutInSeconds: 10 })).toMatchSnapshot();
  const details = await until(() => raw("get_run_details", { runId }), (text) => text.includes("[COMPLETED]"));
  expect(plain(details)).toMatchSnapshot();
  expect(await record(ask, [["list_runs"], ["list_runs", { status: "FAILED" }]])).toMatchSnapshot();
  expect(await ask("get_span_details", { runId, spanId: details.match(/\[([0-9a-f]{16})\]/)![1] })).toMatchSnapshot();
  const again = await raw("replay_run", { runId, tags: ["y"] });
  expect(plain(again)).toMatchSnapshot();
  expect(await ask("cancel_run", { runId: again.match(/run_\w+/g)!.find((id) => id !== runId) })).toMatchSnapshot();
  const query = { query: "select task_identifier, status, count() as n from runs group by task_identifier, status order by status", period: "1d" };
  expect(await until(() => ask("query", query), (text) => text.includes("Canceled"))).toMatchSnapshot();
  expect(await until(() => ask("run_dashboard_query", { dashboardKey: "overview", widgetId: "9lDDdebQ" }), (text) => text.includes("\n2<"))).toMatchSnapshot();
}, 60_000);

test("it changes dashboards and prompts", async () => {
  const w = await startWorker([]);
  await w.register([{ id: "one" }], "a", { prompts: [greeting] });
  const { ask, raw } = await agent(w.projectRef, account().pat);
  const widget = { title: "Runs", query: "select count() as n from runs", display: { type: "bignumber", column: "n", aggregation: "sum" } };
  const made = await raw("create_dashboard", { title: "Mine", widgets: [widget] });
  expect(plain(made)).toMatchSnapshot();
  const dashboardId = made.match(/id: `(\w+)`/)![1];
  const slug = "greeting";
  expect(
    await record(ask, [
      ["set_dashboard_widgets", { dashboardId, title: "Ours", widgets: [widget, { ...widget, title: "More" }] }], ["create_dashboard", { title: "Bad", widgets: [{ ...widget, query: "select nothing from nowhere" }] }],
      ["list_prompts"], ["update_prompt_override", { slug, textContent: "early" }], ["create_prompt_override", { slug, textContent: "Yo {{name}}" }], ["update_prompt_override", { slug, textContent: "Hey {{name}}" }],
      ["get_prompt_versions", { slug }], ["promote_prompt_version", { slug, version: 2 }], ["remove_prompt_override", { slug }], ["reactivate_prompt_override", { slug, version: 2 }], ["list_prompts"],
    ]),
  ).toMatchSnapshot();
}, 60_000);

test("it talks to a session and lists what was deployed", async () => {
  const w = await startWorker([{ id: "talk", triggerSource: "agent" }]);
  const { ask, raw } = await agent(w.projectRef, account().pat);
  const chat = await raw("start_agent_chat", { agentId: "talk" });
  expect(plain(chat)).toMatchSnapshot();
  const sessionId = chat.match(/Chat ID: (\S+)/)![1];
  expect(
    await record(async (name, args) => (await ask(name, { ...args, sessionId })), [
      ["read_session_channel", { channel: "control", io: "in" }], ["write_session_channel", { channel: "control", value: { pause: true } }], ["read_session_channel", { channel: "control", io: "in" }], ["read_session_channel", { channel: "seen", io: "out" }],
    ]),
  ).toMatchSnapshot();
  const d = await deployer();
  await d.deploy([{ id: "one" }]);
  const other = await agent(d.projectRef, d.pat);
  expect(await record(other.ask, [["list_deploys", { environment: "prod" }], ["get_current_worker", { environment: "prod" }], ["get_report", { key: "nothing", environment: "prod" }]])).toMatchSnapshot();
}, 60_000);

test("it runs the code of a project by itself", async () => {
  const { projectRef, pat } = account();
  const { ask, raw } = await agent(projectRef, pat);
  const configPath = join(import.meta.dir, "example");
  expect(await raw("start_dev_server", { configPath })).toMatch(/ready/i);
  expect(await raw("dev_server_status")).toMatch(/ready/i);
  const made = await raw("trigger_task", { taskId: "echo", payload: {}, configPath });
  const runId = made.match(/run_\w+/)![0];
  expect(await raw("wait_for_run_to_complete", { runId, timeoutInSeconds: 30 })).toContain("Status: completed");
  expect(await ask("stop_dev_server")).toMatchSnapshot();
}, 90_000);
