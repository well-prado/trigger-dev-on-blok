// The rules of migrations/0122 for what a person changes: groups that lose an alert, and what is refused.
//   TEST_DATABASE=postgres://postgres@127.0.0.1:5499/postgres bun test tests
import type { SQL } from "bun";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { rules } from "./rules.ts";

type Row = Record<string, unknown>;

let db: SQL;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ db, close } = await rules(/\.sql$/));
  await db`INSERT INTO environments (id, organization_id, project_id, slug, type, api_key_hash, api_key_sealed) VALUES ('prod', 'org', 'p', 'prod', 'PRODUCTION', 'prod', 'sealed'), ('dev', 'org', 'p', 'dev', 'DEVELOPMENT', 'dev', 'sealed')`;
}, 60_000);
beforeEach(async () => void (await db`DELETE FROM monitoring_alerts`));
afterAll(() => close());

const wanted = (more: Row = {}) => ({ capabilityKey: "runs.volume", params: {}, condition: { kind: "threshold" }, notifiers: [], shownName: "Runs", ...more });
const made = async (alerts: Row[], group: Row | null = null) =>
  JSON.parse((await db`SELECT (a).body AS body FROM create_monitoring_alert('prod', 'u', ${JSON.stringify({ refusal: null, alerts, group })}::text::json) a`)[0].body).alert.id as string;
const alert = () => made([wanted()]);
const group = (memberAlertIds: string[]) => made([], { alert: wanted({ capabilityKey: "alerts.group", condition: { kind: "state", stateKey: "group", compositeMode: "any" } }), memberAlertIds });
const change = async (id: string, said: Row, environment = "prod") => ({ ...(await db`SELECT * FROM change_monitoring_alert(${environment}, 'u', ${id}, ${JSON.stringify(said)}::text::json)`)[0] });
const kept = async (id: string) => (await db`SELECT * FROM monitoring_alerts WHERE id = ${id}`)[0];
const channel = async (environmentTypes?: string[]) => {
  const said = { name: "x", kind: "webhook", address: "http://a", alertTypes: [], sealedSecret: "s", secretMark: "m", ownSecret: true, ...(environmentTypes && { environmentTypes }) };
  return (await db`SELECT (save_alert_channel('p', ${JSON.stringify(said)}::text::json)).id`)[0].id as string;
};
const done = { status: 200, problem: null };

test("a group goes on without an alert that is deleted, and ends when one is left", async () => {
  const [a, b, c] = [await alert(), await alert(), await alert()];
  const id = await group([a, b, c]);
  await db`UPDATE monitoring_alerts SET lifecycle = 'stopped' WHERE id IN (${a}, ${b})`;
  expect(await change(a, { intent: "delete" })).toEqual(done);
  expect((await kept(id)).condition.memberAlertIds).toEqual([b, c]);
  expect(await change(b, { intent: "delete" })).toEqual(done);
  expect(await kept(id)).toBeUndefined();
  expect(await kept(c)).toMatchObject({ group_id: null, lifecycle: "active" });
});

test("a group that starts again takes back the alerts that are free, and needs two", async () => {
  const [a, b, c] = [await alert(), await alert(), await alert()];
  const id = await group([a, b, c]);
  const told = `channel:${await channel()}`;
  await change(id, { intent: "stop" });
  expect(await kept(id)).toMatchObject({ lifecycle: "stopped" });
  await db`UPDATE monitoring_alerts SET group_id = NULL, lifecycle = 'active' WHERE id IN (${a}, ${b}, ${c})`;
  await db`UPDATE monitoring_alerts SET lifecycle = 'stopped' WHERE id = ${c}`;
  expect(await change(id, { intent: "activate", notifierIds: told })).toEqual(done);
  expect((await kept(id)).condition.memberAlertIds).toEqual([a, b]);
  await db`UPDATE monitoring_alerts SET lifecycle = 'stopped' WHERE id = ${id}`;
  await db`UPDATE monitoring_alerts SET group_id = NULL, lifecycle = 'stopped' WHERE id = ${a}`;
  expect(await change(id, { intent: "activate", notifierIds: told })).toEqual({ status: 400, problem: "Only 1 of 2 alerts can be regrouped; ungroup and create the group again" });
});

test("an alert is changed only where it is, and only as it can be", async () => {
  const id = await alert();
  expect(await change(id, { intent: "stop" }, "dev")).toEqual({ status: 404, problem: "Alert not found" });
  expect(await change(id, { intent: "resolve" })).toMatchObject({ status: 400 });
  expect(await change(id, { intent: "ungroup" })).toMatchObject({ status: 400 });
  expect(await change(id, { intent: "delete" })).toMatchObject({ status: 400 });
  expect(await kept(id)).toMatchObject({ lifecycle: "active" });
});

test("an edit keeps what it does not say, and refuses a past end and a channel that hears nothing here", async () => {
  const id = await alert();
  const [here, elsewhere] = [await channel(), await channel(["STAGING"])];
  expect(await change(id, { intent: "edit", name: "Many" })).toEqual(done);
  expect(await kept(id)).toMatchObject({ name: "Many", expires_at: null });
  const soon = new Date(Date.now() + 3_600_000).toISOString();
  expect(await change(id, { intent: "edit", expiresAt: soon, notifierIds: `channel:${here}` })).toEqual(done);
  expect(await kept(id)).toMatchObject({ name: "Many", expires_at: new Date(soon), notifiers: [{ type: "channel", channelId: here }] });
  for (const [said, problem] of [
    [{ expiresAt: "2020-01-01T00:00:00Z" }, "Pick an expiry in the future"],
    [{ expiresAt: "tomorrow" }, "Pick an expiry in the future"],
    [{ expiresAt: "2030-13-45" }, "Pick an expiry in the future"],
    [{ notifierIds: `channel:${elsewhere}` }, "Channel is not available"],
    [{ notifierIds: "chat:1" }, "Chat notifiers are not supported"],
    [{ notifierIds: "me" }, "Invalid notifier"],
  ] as const) expect(await change(id, { intent: "edit", name: "Other", ...said })).toEqual({ status: 400, problem });
  expect(await change(id, { intent: "edit", expiresAt: "none" })).toEqual(done);
  expect(await kept(id)).toMatchObject({ name: "Many", expires_at: null });
});
