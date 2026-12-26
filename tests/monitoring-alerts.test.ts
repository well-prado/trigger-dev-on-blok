// The rules of migrations/0033 that depend on who comes first, or on days going by.
//   TEST_DATABASE=postgres://postgres@127.0.0.1:5499/postgres bun test tests
import type { SQL } from "bun";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { rules } from "./rules.ts";

type Row = Record<string, unknown>;

let db: SQL;
let close: () => Promise<void>;

beforeAll(async () => {
  ({ db, close } = await rules(/./));
  await db`INSERT INTO environments (id, organization_id, project_id, slug, type, api_key_hash, api_key_sealed) VALUES ('prod', 'org', 'p', 'prod', 'PRODUCTION', 'prod', 'sealed'), ('dev', 'org', 'p', 'dev', 'DEVELOPMENT', 'dev', 'sealed')`;
});
beforeEach(async () => void (await db`DELETE FROM monitoring_alerts`));
afterAll(() => close());

const wanted = (more: Row = {}) => ({ capabilityKey: "runs.volume", params: {}, condition: { kind: "threshold" }, notifiers: [], shownName: "Runs", ...more });
const answered = async (rows: Promise<Row[]>) => {
  const [{ status, body }] = (await rows) as [{ status: number; body: string }];
  return { status, body: JSON.parse(body) };
};
const draft = (alerts: Row[], group: Row | null = null, environment = "prod") =>
  answered(db`SELECT (a).* FROM create_monitoring_alert(${environment}, 'u', ${JSON.stringify({ refusal: null, alerts, group })}::text::json) a`);
const add = async (more?: Row, environment?: string) => (await draft([wanted(more)], null, environment)).body.alert.id as string;
const group = (memberAlertIds: string[], alerts: Row[] = [], more: Row = {}) =>
  draft(alerts, { alert: wanted({ capabilityKey: "alerts.group", condition: { kind: "state" }, ...more }), memberAlertIds });
const act = (id: string, action: string) => answered(db`SELECT (a).* FROM act_on_monitoring_alert('p', 'u', ${id}, ${action}) a`);
const take = async (most = 100) => (await db`SELECT * FROM take_monitoring_alerts(${most})`) as { id: string; lease: string }[];
const settle = async ({ id, lease }: { id: string; lease: string }, found: Row) => (await db`SELECT settle_monitoring_alert(${id}, ${lease}, ${JSON.stringify(found)}::text::json) AS done`)[0].done as boolean;
const kept = async (id: string) => (await db`SELECT * FROM monitoring_alerts WHERE id = ${id}`)[0];
const events = async (id: string) => (await db`SELECT type FROM monitoring_alert_events WHERE alert_id = ${id} ORDER BY at, id`).map(({ type }: Row) => type);

const later = () => new Date(Date.now() + 60_000).toISOString();
const raised = (more: Row = {}) => ({ attention: "needs_attention", observedCondition: "met", nextEvaluationAt: later(), notify: true, events: [{ type: "raised", at: new Date().toISOString(), facts: {} }], ...more });
async function channel(address: string) {
  const said = { name: "x", kind: "webhook", address, alertTypes: [], sealedSecret: "s", secretMark: "m", ownSecret: true };
  return (await db`SELECT (save_alert_channel('p', ${JSON.stringify(said)}::text::json)).id`)[0].id as string;
}
const told = async (channelId: string) => (await db`SELECT raised FROM alerts WHERE channel_id = ${channelId}`).map(({ raised }: { raised: Row }) => raised.id);

test("an alert is evaluated by one at a time, and again only when it is due", async () => {
  const ids = await Promise.all(Array.from({ length: 30 }, () => add()));
  const taken = (await Promise.all(Array.from({ length: 10 }, () => take(10)))).flat();
  expect(taken.map(({ id }) => id).toSorted()).toEqual(ids.toSorted());
  const one = taken[0]!;
  expect(await settle(one, { nextEvaluationAt: later() })).toBe(true);
  expect(await take()).toHaveLength(0);
  await db`UPDATE monitoring_alerts SET next_evaluation_at = now() WHERE id = ${one.id}`;
  expect((await take()).map(({ id }) => id)).toEqual([one.id]);
});

test("who comes back after its lease went to another changes nothing", async () => {
  const id = await add();
  const [first] = await take();
  await db`UPDATE monitoring_alerts SET leased_until = now() - interval '1 second' WHERE id = ${id}`;
  const [second] = await take();
  expect(await settle(first!, raised())).toBe(false);
  expect(await kept(id)).toMatchObject({ attention: "clear", lease: second!.lease });
  expect(await settle(second!, raised())).toBe(true);
  expect(await settle(second!, raised())).toBe(false);
  expect(await events(id)).toEqual(["raised"]);
});

test("an answer that comes after someone resolved or stopped the alert changes nothing", async () => {
  const id = await add();
  await settle((await take())[0]!, raised({ nextEvaluationAt: new Date().toISOString() }));
  const [late] = await take();
  expect((await act(id, "resolve")).status).toBe(200);
  expect(await settle(late!, raised())).toBe(false);
  const [again] = await take();
  expect((await act(id, "stop")).status).toBe(200);
  expect(await settle(again!, raised())).toBe(false);
  expect(await kept(id)).toMatchObject({ lifecycle: "stopped", attention: "clear" });
  expect(await act(id, "stop")).toEqual({ status: 409, body: { error: "Alert cannot be stopped from its current state" } });
  expect(await take()).toHaveLength(0);
});

test("an alert ends when its time is up, and frees those it spoke for", async () => {
  const [a, b] = [await add(), await add()];
  const { body } = await group([a, b], [], { expiresAt: later() });
  expect((await kept(a)).group_id).toBe(body.alert.id);
  await db`UPDATE monitoring_alerts SET expires_at = now() - interval '1 second', attention = 'needs_attention' WHERE id = ${body.alert.id}`;
  expect((await take()).map(({ id }) => id).toSorted()).toEqual([a, b].toSorted());
  expect(await kept(body.alert.id)).toMatchObject({ lifecycle: "expired", attention: "clear" });
  expect(await events(body.alert.id)).toEqual(["expired"]);
  expect((await kept(a)).group_id).toBeNull();
});

test("a group speaks for its alerts until it is taken apart", async () => {
  const [own, shared] = [await channel("http://own"), await channel("http://shared")];
  const notifiers = (id: string) => [{ type: "channel", channelId: id }];
  const { body } = await group([await add({ notifiers: notifiers(own) })], [wanted({ notifiers: notifiers(own) })], { notifiers: notifiers(shared) });
  const everyone = await take();
  expect(everyone).toHaveLength(3);
  for (const one of everyone) await settle(one, raised({ nextEvaluationAt: new Date().toISOString() }));
  expect(await told(own)).toEqual([]);
  expect(await told(shared)).toEqual([body.alert.id]);
  expect((await act(body.alert.id, "ungroup")).status).toBe(200);
  for (const one of await take()) await settle(one, raised());
  expect(await told(own)).toHaveLength(2);
});

test("a channel is told once of an alert, whatever it is named, and one that is gone is not", async () => {
  const id = await channel("http://once");
  const alert = await add({ notifiers: [id, id, "gone"].map((channelId) => ({ type: "channel", channelId })) });
  await settle((await take())[0]!, raised());
  expect(await told(id)).toEqual([alert]);
});

test("an alert is in one group, of its environment, that is no group itself", async () => {
  const [a, b, elsewhere] = [await add(), await add(), await add({}, "dev")];
  const refused = async (ids: string[]) => (await group(ids)).body.error;
  expect(await refused([a, elsewhere])).toBe("Every alert must be in this environment");
  // Two groups that want the same alerts at once: one has them.
  const both = await Promise.all([group([a, b]), group([b, a])]);
  expect(both.map(({ status }) => status).toSorted()).toEqual([200, 422]);
  const made = both.find(({ status }) => status === 200)!.body.alert.id;
  expect(await refused([a, await add()])).toBe("An alert is already in a group");
  expect(await refused([made, await add()])).toBe("A group can't contain another group");
  const stopped = await add();
  await act(stopped, "stop");
  expect(await refused([stopped, await add()])).toBe("Every alert must be active");
});

test("the rows an alert was told of are forgotten when they can no longer be read", async () => {
  const id = await add();
  const row = (sourceEventId: string, expiresAt: string) => ({ sourceEventId, rowTime: later(), expiresAt });
  await settle((await take())[0]!, raised({ occurrences: [row("old", new Date(0).toISOString()), row("new", later())], latestAt: later() }));
  expect(await kept(id)).toMatchObject({ occurrences_since_raise: 2, occurrences_total: "2" });
  await take();
  expect(await db`SELECT source_event_id AS id FROM monitoring_alert_seen WHERE alert_id = ${id}`.values()).toEqual([["new"]]);
});
