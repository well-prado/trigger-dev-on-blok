// The tools of the MCP server that change alerts and dashboards. Each is approved first; mcp-changes.test.ts has what an
// approval is, and monitoring-alerts.test.ts and dashboards.test.ts what an alert and a dashboard are.
//   TARGET=blok bun account.ts && CHROMIUM=... TARGET=blok bun test mcp-boards.test.ts
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { agent, approveAndDo, ask, closeAgents, decide, linkIn, refusedTo } from "./agent.ts";
import { deployer } from "./deployer.ts";
import { closeBrowser, owner as signedIn } from "./page.ts";
import type { Browser } from "./person.ts";
import { TARGET } from "./target.ts";
import { call, must, until } from "./worker.ts";

type Json = Record<string, any>;
let owner: Awaited<ReturnType<typeof deployer>>;
let mine: Client;
let me: Browser;
const inProd = (args: object = {}) => ({ projectRef: owner.projectRef, environment: "prod", ...args });
const done = (name: string, args: object) => approveAndDo(mine, me, name, inProd(args));
const refused = (name: string, args: object, why: RegExp) => refusedTo(mine, name, inProd(args), why);
const idIn = (text: string, prefix: string) => new RegExp(`${prefix}_[A-Za-z0-9]+`).exec(text)![0];

const alerts = (path = "?environment=prod") => must(call("GET", `/api/v1/projects/${owner.projectRef}/monitoring-alerts${path}`, owner.pat)) as Promise<Json>;
const alert = async (id: string) => (await alerts(`/${id}`)).alert as Json;
const many = { capabilityKey: "runs.volume", params: { windowSec: 600 }, condition: { kind: "threshold", operator: ">", value: 90_000, windowSec: 600 }, behavior: {} };
async function channel(name: string) {
  const made = await must(call("POST", `/api/v1/projects/${owner.projectRef}/alertChannels`, owner.pat, { name, alertTypes: [], channel: "webhook", channelData: { url: `https://hooks.example.com/${name}`, secret: "shh" }, environmentTypes: ["PRODUCTION"] }));
  return { type: "channel", channelId: await TARGET.channelId(made.id) };
}
const newAlert = async (more: object) => idIn(await done("create_alert", { ...many, notifiers: [main], ...more }), "alert");
let main: { type: string; channelId: string };

beforeAll(async () => {
  owner = await deployer();
  await owner.deploy([{ id: "a" }]);
  [mine, me, main] = await Promise.all([agent(owner.pat), signedIn(), channel("main")]);
}, 60_000);
afterAll(() => Promise.all([closeAgents(), closeBrowser()]));

test("an alert is made, changed, stopped, activated and deleted", async () => {
  await refused("create_alert", { ...many, notifiers: [main], capabilityKey: "runs.none" }, /nothing changed/i);
  await refused("create_alert", { ...many, notifiers: [{ type: "channel", channelId: "nobody" }] }, /channel/i);
  await refused("create_alert", { ...many, notifiers: [main], capabilityKey: "alerts.group" }, /cannot be created from this tool/);

  // What the person reads before approving tells where the alert leads.
  const args = inProd({ ...many, notifiers: [main], name: "Many runs" });
  const path = linkIn((await ask(mine, "create_alert", args)).text);
  const page = await (await me.open(path)).text();
  for (const said of ["Many runs", "hooks.example.com", "runs.volume"]) expect(page).toContain(said);
  await decide(me, path, "approve");
  const id = idIn((await ask(mine, "create_alert", args)).text, "alert");
  expect(await alert(id)).toMatchObject({ name: "Many runs", lifecycle: "active", capabilityKey: "runs.volume", notifiers: [main] });

  const other = await channel("other");
  await done("update_alert", { alertId: id, name: "Too many", notifiers: [other], expiresAt: "2090-01-01T00:00:00.000Z" });
  expect(await alert(id)).toMatchObject({ name: "Too many", notifiers: [other], expiresAt: "2090-01-01T00:00:00.000Z" });
  await refused("update_alert", { alertId: id, name: "Too many" }, /already has these settings/);
  await refused("update_alert", { alertId: id, compositeMode: "all" }, /only applies to alert groups/);
  await refused("update_alert", { alertId: id, expiresAt: "2020-01-01T00:00:00Z" }, /expiry in the future/);
  await done("update_alert", { alertId: id, expiresAt: "none" });
  expect(await alert(id)).toMatchObject({ name: "Too many", expiresAt: null });

  await refused("activate_alert", { alertId: id }, /already active/);
  await refused("delete_alert", { alertId: id }, /stop it with stop_alert first/);
  await refused("resolve_alert", { alertId: id }, /Only an alert that needs attention|nothing changed/).catch(async () => {
    // The original says so only after the approval.
    const text = await ask(mine, "resolve_alert", inProd({ alertId: id }));
    await decide(me, linkIn(text.text), "approve");
    expect(await ask(mine, "resolve_alert", inProd({ alertId: id }))).toMatchObject({ isError: true });
  });
  await done("stop_alert", { alertId: id });
  expect((await alert(id)).lifecycle).toBe("stopped");
  await refused("stop_alert", { alertId: id }, /already stopped/);
  await done("activate_alert", { alertId: id, notifiers: [main] });
  expect(await alert(id)).toMatchObject({ lifecycle: "active", notifiers: [main] });
  await done("stop_alert", { alertId: id });
  await done("delete_alert", { alertId: id });
  expect((await call("GET", `/api/v1/projects/${owner.projectRef}/monitoring-alerts/${id}`, owner.pat)).status).toBe(404);
  await refused("stop_alert", { alertId: id }, /Alert not found/);
}, 90_000);

test("an alert that was raised is resolved", async () => {
  await owner.trigger("a");
  const id = await newAlert({ name: "Any run", condition: { ...many.condition, value: 0 } });
  await until(() => alert(id), ({ attention }) => attention === "needs_attention", 60_000);
  await refused("stop_alert", { alertId: id }, /needs attention/);
  await done("resolve_alert", { alertId: id });
  expect((await alert(id)).resolvedAt).toBeString();
}, 90_000);

test("alerts are grouped and go on alone after", async () => {
  const [a, b] = [await newAlert({ name: "One" }), await newAlert({ name: "Two" })];
  await refused("create_alert_group", { name: "All", notifiers: [main] }, /memberAlertIds or members/);
  await refused("create_alert_group", { name: "All", notifiers: [main], memberAlertIds: [a] }, /at least 2 alerts/);
  await refused("create_alert_group", { name: "All", notifiers: [main], memberAlertIds: [a, "alert_nothing"] }, /not found/);
  const group = idIn((await done("create_alert_group", { name: "All", notifiers: [main], memberAlertIds: [a, b], compositeMode: "all" })).replace(a, "").replace(b, ""), "alert");
  const all = (await alerts()).alerts as Json[];
  const made = all.find(({ capabilityKey }) => capabilityKey === "alerts.group")!;
  expect(made).toMatchObject({ name: "All", condition: { compositeMode: "all", memberAlertIds: [a, b] } });
  expect((await alert(a)).groupId).toBe(made.id);
  expect(group).toBeString();

  await refused("ungroup_alert", { alertId: a }, /not a group/);
  await refused("create_alert_group", { name: "More", notifiers: [main], memberAlertIds: [a, b] }, /already in the group/);
  await done("update_alert", { alertId: made.id, compositeMode: "any" });
  expect((await alert(made.id)).condition.compositeMode).toBe("any");
  await done("ungroup_alert", { alertId: made.id });
  expect(await alert(a)).toMatchObject({ groupId: null, lifecycle: "active" });

  const one = (name: string) => ({ ...many, notifiers: [main], name });
  await done("create_alert_group", { name: "New", notifiers: [main], members: [one("Three"), one("Four")] });
  const after = (await alerts()).alerts as Json[];
  const second = after.find(({ capabilityKey }) => capabilityKey === "alerts.group")!;
  expect(after.filter(({ groupId }) => groupId === second.id).map(({ name }) => name).sort()).toEqual(["Four", "Three"]);
}, 90_000);

test("a dashboard is made, changed and deleted", async () => {
  const board = (id: string) => must(call("GET", `/api/v1/query/dashboards/${id}`, owner.secretKey)) as Promise<Json>;
  const table = { type: "table", prettyFormatting: true, sorting: [] };
  const count = { id: "count", title: "Runs", query: "SELECT count() AS n FROM runs", display: table };
  const heading = { id: "top", title: "Top", display: { type: "title" } };

  const id = idIn(await done("create_dashboard", { title: "Mine", description: "What runs", widgets: [heading, count] }), "dashboard");
  expect(await board(id)).toMatchObject({ title: "Mine", description: "What runs", widgets: [{ id: "top" }, { id: "count", title: "Runs", position: { x: 0, y: 2, w: 12, h: 15 } }] });
  const empty = idIn(await done("create_dashboard", { title: "Empty" }), "dashboard");
  expect((await board(empty)).widgets).toEqual([]);

  await refused("update_dashboard", { dashboardId: id, title: "Mine" }, /already has this title/);
  await done("update_dashboard", { dashboardId: id, title: "Ours", description: "" });
  expect(await board(id)).toMatchObject({ title: "Ours", description: "" });

  await refused("update_dashboard_widget", { dashboardId: id, widgetId: "count" }, /No changes given/);
  await refused("update_dashboard_widget", { dashboardId: id, widgetId: "none", title: "x" }, /not found on this dashboard/);
  await refused("update_dashboard_widget", { dashboardId: id, widgetId: "count", title: "Runs" }, /already has these values/);
  await refused("update_dashboard_widget", { dashboardId: id, widgetId: "count", query: "SELECT n FROM nothing" }, /nothing/);
  await done("update_dashboard_widget", { dashboardId: id, widgetId: "count", title: "All runs", position: { x: 0, y: 2, w: 6, h: 9 } });
  expect((await board(id)).widgets).toMatchObject([{ id: "top" }, { ...count, title: "All runs", position: { x: 0, y: 2, w: 6, h: 9 } }]);

  await done("set_dashboard_widgets", { dashboardId: id, widgets: [{ ...count, title: "Only" }] });
  expect((await board(id)).widgets).toMatchObject([{ id: "count", title: "Only", position: { w: 6 } }]);

  // What was approved is of the dashboard as it was then.
  const first = await ask(mine, "delete_dashboard", inProd({ dashboardId: id }));
  await decide(me, linkIn(first.text), "approve");
  await must(call("PATCH", `/api/v1/query/dashboards/${id}`, owner.secretKey, { title: "Changed" }));
  expect(await ask(mine, "delete_dashboard", inProd({ dashboardId: id }))).toMatchObject({ isError: true });
  expect((await board(id)).title).toBe("Changed");
  await done("delete_dashboard", { dashboardId: id });
  expect((await call("GET", `/api/v1/query/dashboards/${id}`, owner.secretKey)).status).toBe(404);
  await refused("delete_dashboard", { dashboardId: id }, /not found/i);
}, 90_000);
