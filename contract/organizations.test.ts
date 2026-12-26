// The people of an organization, as a program manages them with a person's token.
import { expect, test } from "bun:test";
import { visitor } from "./person.ts";
import { TARGET } from "./target.ts";
import { call, must, type Answer } from "./worker.ts";

const letters = () => crypto.randomUUID().slice(0, 8);
const [boss, guest] = [`boss-${letters()}@example.com`, `guest-${letters()}@example.com`];
const [a, b] = [await visitor(boss), await visitor(guest)];
const as = (who: { pat: string }) => (method: string, path: string, body?: unknown) => call(method, `/api/v1/orgs${path}`, who.pat, body);
const [mine, theirs] = [as(a), as(b)];
const org = await must(mine("POST", "", { title: "People" }));
/** An answer without what differs each time. */
const shown = ({ status, body }: Answer) => ({
  status,
  // The host words what a schema refuses its own way.
  body: status === 400 && /^Validation error|invalid|emails/.test(body.error) ? "refused" : JSON.parse(JSON.stringify(body, (key, value) => (key === "id" || key === "inviteId" ? "id" : key === "updatedAt" ? "date" : value)).replaceAll(boss, "boss@example.com").replaceAll(guest, "guest@example.com").replaceAll(org.slug, "slug")),
});

test("a person says their name once", async () => {
  const say = (name: unknown) => call("POST", "/api/v1/profile/complete", b.pat, { name });
  expect(shown(await say("Al")).status).toBe(400);
  expect(shown(await say("  Guest Person "))).toEqual({ status: 200, body: { updated: true } });
  expect(shown(await say("Another Name"))).toEqual({ status: 200, body: { updated: false } });
  expect((await call("POST", "/api/v1/profile/complete", "tr_pat_none", { name: "Nobody" })).status).toBe(401);
});

test("an organization is renamed by its id or slug", async () => {
  const answers = [
    await mine("PATCH", `/${org.id}`, { title: "  Renamed  " }),
    await mine("PATCH", `/${org.slug}`, { title: "Ab" }),
    await mine("PATCH", `/${org.slug}`, { title: "x".repeat(51) }),
    await mine("PATCH", `/${org.slug}`, {}),
    await mine("PATCH", "/nowhere", { title: "Nowhere" }),
    await theirs("PATCH", `/${org.id}`, { title: "Taken" }),
  ];
  expect((await mine("PUT", `/${org.id}`, { title: "Put" })).status).toBe(405);
  expect(answers.map(shown)).toMatchSnapshot();
});

test("people are invited, join, are listed and are taken out", async () => {
  const since = new Date();
  const invites = `/${org.slug}/invites`;
  const members = `/${org.slug}/members`;
  const said: Record<string, unknown> = {};
  const say = async (name: string, answer: Promise<Answer>) => {
    const got = await answer;
    said[name] = shown(got);
    return got.body;
  };
  await say("nobody else yet", mine("GET", members));
  await say("no address", mine("POST", invites, { emails: [] }));
  await say("not an address", mine("POST", invites, { emails: ["nobody"] }));
  await say("too many", mine("POST", invites, { emails: Array.from({ length: 51 }, (_, i) => `p${i}@example.com`) }));
  await say("outsider invites", theirs("POST", invites, { emails: ["x@example.com"] }));
  await say("outsider reads", theirs("GET", members));
  const { invited } = await say("invited", mine("POST", invites, { emails: [` ${guest.toUpperCase()} `, "other@example.com", boss, "other@example.com"] }));
  await say("again", mine("POST", invites, { emails: [guest, boss] }));
  const { invites: waiting } = await say("waiting", mine("GET", members));
  expect(waiting.map((i: { id: string }) => i.id).toSorted()).toEqual(invited.map((i: { id: string }) => i.id).toSorted());
  const other = invited.find((i: { email: string }) => i.email === "other@example.com").id;
  await say("outsider takes it back", theirs("DELETE", `${invites}/${other}`));
  await say("taken back", mine("DELETE", `${invites}/${other}`));
  await say("taken back twice", mine("DELETE", `${invites}/${other}`));

  // The letter says who invites; the guest opens the page and accepts.
  await Bun.sleep(1500);
  expect(await TARGET.mails(since)).toContain(guest);
  const inviteId = invited.find((i: { email: string }) => i.email === guest).id;
  const joined = await b.browser.open("/invites", { method: "POST", body: new URLSearchParams({ inviteId, organizationId: org.id, intent: "accept" }) });
  expect(joined.status).toBeLessThan(400);
  const { members: both } = await say("joined", theirs("GET", members));
  expect(both).toHaveLength(2);
  const idOf = (email: string) => both.find((m: { user: { email: string } }) => m.user.email === email).id;

  await say("nobody by that id", mine("DELETE", `${members}/nobody`));
  await say("taken out", mine("DELETE", `${members}/${idOf(guest)}`));
  await say("no longer there", theirs("GET", members));
  await say("the last one stays", mine("DELETE", `${members}/${idOf(boss)}`));
  expect(said).toMatchSnapshot();
});

test("audit events are not there until they are turned on", async () => {
  expect([await mine("GET", `/${org.id}/audit-events`), await theirs("GET", `/${org.id}/audit-events`)].map(shown)).toMatchSnapshot();
});

test("an organization is deleted with its projects", async () => {
  const { externalRef } = await must(mine("POST", `/${org.slug}/projects`, { name: "Going away" }));
  const { apiKey } = await must(call("GET", `/api/v1/projects/${externalRef}/dev`, a.pat));
  expect((await theirs("DELETE", `/${org.id}`)).status).toBe(404);
  expect(shown(await mine("DELETE", `/${org.id}`))).toEqual({ status: 200, body: { id: "id" } });
  expect(shown(await mine("DELETE", `/${org.id}`))).toMatchSnapshot();
  expect((await mine("GET", "")).body).toEqual([]);
  expect((await call("GET", "/api/v1/runs", apiKey)).status).toBe(401);
});
