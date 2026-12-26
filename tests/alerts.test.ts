// The rules of migrations/0022 that take minutes to see from outside: when an error is news, and what becomes of an alert that is not sent.
//   TEST_DATABASE=postgres://postgres@127.0.0.1:5499/postgres bun test tests
import type { SQL } from "bun";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rules } from "./rules.ts";

let db: SQL;
let close: () => Promise<void>;
let count = 0;

beforeAll(async () => ({ db, close } = await rules(/^(0007|0008|0009|0010|0011|0013|0014|0015|0016|0020|0021|0022|0023|0025|0032)/)));
afterAll(() => close());

const plain = (rows: object[]) => rows.map((row) => ({ ...row }));

/** A project of its own, so that no test sees the alerts of another. */
async function project() {
  const id = `p${++count}`;
  const [prod, dev] = [`${id}_prod`, `${id}_dev`];
  await db`INSERT INTO projects (id, organization_id, external_ref, slug, name) VALUES (${id}, 'org', ${id}, ${id}, 'Shop')`;
  await db`INSERT INTO environments (id, organization_id, project_id, slug, type, api_key_hash, api_key_sealed)
    VALUES (${prod}, 'org', ${id}, 'prod', 'PRODUCTION', ${prod}, 'sealed'), (${dev}, 'org', ${id}, 'dev', 'DEVELOPMENT', ${dev}, 'sealed')`;
  const told = new Set<string>();
  const p = {
    prod,
    dev,
    async channel(alertTypes: string[], more: object = {}) {
      const said = { name: "x", kind: "webhook", address: "http://a", alertTypes, sealedSecret: "s", secretMark: "m", ownSecret: true, ...more };
      return (await db`SELECT (save_alert_channel(${id}, ${JSON.stringify(said)}::text::json)).id`)[0].id as string;
    },
    async fail(message: string, environment = prod, status = "FAILED") {
      const run = `run_${++count}`;
      const error = JSON.stringify({ type: "BUILT_IN_ERROR", name: "Error", message, stackTrace: "s" });
      await db`INSERT INTO runs (id, environment_id, task, execution_status, status, note, payload_type, queue, trigger_function, ready_at)
        VALUES (${run}, ${environment}, 'a', 'QUEUED', 'QUEUED', 'made', 'application/json', 'task/a', 'trigger', now())`;
      await db`UPDATE runs SET snapshot_id = DEFAULT, execution_status = 'FINISHED', status = ${status}, error = ${error}::text::json WHERE id = ${run}`;
      return run;
    },
    alerts: async () => plain(await db`SELECT channel_id, run_id FROM alerts WHERE environment_id IN (${prod}, ${dev})`),
    channels: async () => (await db`SELECT count(*)::integer AS n FROM alert_channels WHERE project_id = ${id}`)[0].n as number,
    turnOff: () => db`UPDATE alert_channels SET enabled = false WHERE project_id = ${id}`,
    watched: async () => (await db`SELECT count(*)::integer AS n FROM error_watches WHERE project_id = ${id}`)[0].n === 1,
    /** Looks for errors now, as if a minute had gone by, and gives what this look told. */
    async look() {
      await db`UPDATE error_watches SET due_at = now(), checked_at = checked_at - interval '1 minute' WHERE project_id = ${id}`;
      await db`SELECT watch_errors()`;
      const all = await db`SELECT id, error ->> 'classification' AS news, CAST(error ->> 'count' AS integer) AS count FROM alerts WHERE environment_id = ${prod} AND type = 'error_group'`;
      const now = all.filter((alert: { id: string }) => !told.has(alert.id));
      for (const alert of now) told.add(alert.id);
      return now.map(({ news, count }: { news: string; count: number }) => ({ news, count }));
    },
    async say(message: string, status: string, more: object = {}) {
      const { id: error } = (await db`SELECT 'error_' || error_fingerprint(${JSON.stringify({ type: "BUILT_IN_ERROR", message })}::text::json) AS id`)[0];
      await db`SELECT change_error_group(${prod}, ${error}, ${status}, 'me', ${JSON.stringify(more)}::text::json)`;
    },
  };
  return p;
}

const take = async (most = 100) => (await db`SELECT id FROM take_alerts(${most})`).map(({ id }: { id: string }) => id) as string[];
const query = async (name: string) => (await Bun.file(`${import.meta.dir}/../queries/alerts/${name}.sql`).text()).split("\n").slice(1).join("\n");
const refuse = async (id: string, code = "http_lost") =>
  db.unsafe((await query("refused")).replaceAll(":id", "$1").replaceAll(":problem", "$2").replaceAll(":code", "$3::text"), [id, "500", code]);
const send = async (id: string, answer: string | null) => db.unsafe((await query("sent")).replace(":id", "$1").replace(":answer", "$2"), [id, answer]);
const state = async (id: string) => plain(await db`SELECT state, tries, round(extract(epoch FROM due_at - now()))::integer AS wait FROM alerts WHERE id = ${id}`)[0];

test("a run is told to the channels that ask for its kind of environment, and only when it failed", async () => {
  const p = await project();
  await p.channel(["run_failure"], { name: "off" });
  await p.turnOff();
  const all = await p.channel(["run_failure"]);
  await p.channel(["run_failure"], { environmentTypes: ["STAGING"] });
  await p.channel(["deployment_success"]);
  await Promise.all([p.fail("a", p.dev), p.fail("b", p.prod, "EXPIRED"), p.fail("c", p.prod, "CANCELED")]);
  const run = await p.fail("d");
  expect(await p.alerts()).toEqual([{ channel_id: all, run_id: run }]);
  await take();
});

test("two calls alike make one channel", async () => {
  const p = await project();
  expect(new Set(await Promise.all(Array.from({ length: 10 }, () => p.channel(["run_failure"])))).size).toBe(1);
  expect(new Set(await Promise.all(Array.from({ length: 10 }, (_, i) => p.channel(["run_failure"], { key: "k", name: `n${i}` })))).size).toBe(1);
  expect(await p.channels()).toBe(2);
});

test("an alert is handed out once, again if nobody said how it went, and given up after three refusals", async () => {
  const p = await project();
  await p.channel(["run_failure"]);
  await Promise.all(Array.from({ length: 40 }, () => p.fail("x")));
  const hands = (await Promise.all(Array.from({ length: 8 }, () => take(10)))).flat();
  while (hands.length < 40) hands.push(...(await take()));
  expect([hands.length, new Set(hands).size]).toEqual([40, 40]);
  expect(await take()).toEqual([]);
  const [lost, refused, sent] = hands as [string, string, string];
  await db`UPDATE alerts SET due_at = now() WHERE id = ${lost}`;
  expect(await take()).toEqual([lost]);

  const seen = [];
  for (let i = 0; i < 4; i++) {
    await refuse(refused);
    seen.push(await state(refused));
  }
  expect(seen).toEqual([
    { state: "pending", tries: 1, wait: 1 },
    { state: "pending", tries: 2, wait: 2 },
    { state: "failed", tries: 3, wait: null },
    { state: "failed", tries: 3, wait: null },
  ]);
  // With no answer it was not sent, and what was sent cannot be refused later.
  await send(sent, null);
  expect(await state(sent)).toMatchObject({ state: "pending", tries: 0 });
  await send(sent, "200");
  await refuse(sent);
  expect(await state(sent)).toEqual({ state: "sent", tries: 1, wait: null });
  expect((await db`SELECT alert_facts(${sent}) AS facts`)[0].facts).toBeNull();
});

test("an error is news once, and again when it is back or no longer to be ignored", async () => {
  const p = await project();
  const old = await p.fail("old");
  await db`UPDATE runs SET finished_at = now() - interval '1 hour' WHERE id = ${old}`;
  await p.channel(["error_group"]);
  await p.fail("old");
  expect(await p.look()).toEqual([]);

  for (let i = 0; i < 3; i++) await p.fail("late");
  expect(await p.look()).toEqual([{ news: "new_issue", count: 3 }]);
  await p.fail("late");
  expect(await p.look()).toEqual([]);

  await p.say("late", "resolved");
  expect(await p.look()).toEqual([]);
  await p.fail("late");
  expect(await p.look()).toEqual([{ news: "regression", count: 5 }]);
  expect(await p.look()).toEqual([]);

  await p.say("late", "ignored");
  await p.fail("late");
  expect(await p.look()).toEqual([]);
  await p.say("late", "ignored", { totalOccurrences: 2 });
  await p.fail("late");
  expect(await p.look()).toEqual([]);
  await p.fail("late");
  expect(await p.look()).toEqual([{ news: "unignored", count: 8 }]);
  await p.say("late", "ignored", { duration: 1 });
  await p.fail("late");
  expect(await p.look()).toEqual([{ news: "unignored", count: 9 }]);
  await p.say("late", "ignored", { occurrenceRate: 1000 });
  await p.fail("late");
  expect(await p.look()).toEqual([]);
  await p.say("late", "ignored", { occurrenceRate: 0.1 });
  await p.fail("late");
  expect(await p.look()).toEqual([{ news: "unignored", count: 11 }]);
  expect(plain(await db`SELECT status, ignored_until_rate FROM error_groups WHERE environment_id = ${p.prod}`)).toEqual([{ status: "unresolved", ignored_until_rate: null }]);
});

test("a project nobody watches is no longer looked at", async () => {
  const p = await project();
  await p.channel(["error_group"]);
  expect(await p.watched()).toBe(true);
  await p.turnOff();
  await p.look();
  expect(await p.watched()).toBe(false);
});

test("an alert refused for being one too many waits without counting, and one that would never be taken is given up at once", async () => {
  const p = await project();
  await p.channel(["run_failure"]);
  const [busy, hopeless] = [await p.fail("a"), await p.fail("b")];
  const alertOf = async (run: string) => (await db`SELECT id FROM alerts WHERE run_id = ${run}`)[0].id as string;
  const [first, second] = [await alertOf(busy), await alertOf(hopeless)];
  for (let i = 0; i < 5; i += 1) await refuse(first, i % 2 ? "http_busy" : "ratelimited");
  expect(await state(first)).toMatchObject({ state: "pending", tries: 0 });
  await refuse(second, "invalid_blocks");
  expect(await state(second)).toMatchObject({ state: "failed", tries: 1 });
  // One that waited for an hour counts again, so it ends.
  await db`UPDATE alerts SET created_at = now() - interval '2 hours' WHERE id = ${first}`;
  for (let i = 0; i < 3; i += 1) await refuse(first, "http_busy");
  expect(await state(first)).toMatchObject({ state: "failed", tries: 3 });
});

test("a visit to Slack ends once, for the person and the browser that began it, and removing Slack turns its channels off", async () => {
  const p = await project();
  await db`INSERT INTO organization_members (id, organization_id, user_id, role) VALUES ('m', 'org', 'ana', 'ADMIN')`;
  const connect = async (person: string, wanted: string | null = null, again = false) =>
    (await db`SELECT connect_slack(${person}, 'acme', ${p.prod.replace("_prod", "")}, 'prod', 'alerts/new?option=slack', ${wanted}, ${again}, 'state', 'browser', 'https://slack') AS made`)[0].made;
  const text = await Bun.file(new URL("../queries/slack/take-visit.sql", import.meta.url)).text();
  const back = async (person: string, browser: string | null) => db.unsafe(text.replaceAll(":state", "'state'").replaceAll(":browser", "$1").replaceAll(":userId", "$2"), [browser, person]);

  expect(await connect("eve")).toBeNull();
  expect(await connect("ana", "/account")).toEqual({ to: "https://slack", connected: false });
  expect([(await back("ana", "other")).length, (await back("ana", null)).length, (await back("eve", "browser")).length]).toEqual([0, 0, 0]);
  expect(plain(await back("ana", "browser"))).toEqual([{ organizationId: "org", returnTo: "/account" }]);
  expect((await back("ana", "browser")).length).toBe(0);
  await connect("ana");
  await db`UPDATE slack_visits SET expires_at = now()`;
  expect((await back("ana", "browser")).length).toBe(0);

  await db`INSERT INTO slack_integrations (id, organization_id, sealed_sender, sealed_reader) VALUES ('i', 'org', 'sealed', 'sealed')`;
  expect(await connect("ana", "//elsewhere")).toEqual({ to: `/orgs/acme/projects/${p.prod.replace("_prod", "")}/env/prod/alerts/new?option=slack`, connected: true });
  const channel = await p.channel(["run_failure"], { kind: "slack", address: "C1", channelName: "ops", integrationId: "i", sealedSecret: "", secretMark: "" });
  expect((await db`SELECT remove_slack('org') AS gone`)[0].gone).toBe(true);
  expect((await db`SELECT enabled FROM alert_channels WHERE id = ${channel}`)[0].enabled).toBe(false);
  await p.fail("quiet");
  expect(await p.alerts()).toEqual([]);
  expect((await db`SELECT remove_slack('org') AS gone`)[0].gone).toBe(false);
});
