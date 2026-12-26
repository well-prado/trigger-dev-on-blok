// Webhooks that come in: addresses for a provider to call, who gets each event, and runs that wait for one.
// Every request is signed the way the provider signs it.
import { expect, test } from "bun:test";
import { createHmac, generateKeyPairSync, sign } from "node:crypto";
import { discordVerifierConfig, githubVerifierConfig, stripeVerifierConfig, webhookProviderConfigs } from "@trigger.dev/core/webhooks";
import { account } from "./target.ts";
import { call, startWorker, until } from "./worker.ts";

const a = account();
const it = (name: string, body: () => Promise<void>) => test(name, body, 60_000);
type Json = Record<string, any>;
type Sent = { body: string; headers: Record<string, string> };

const hmac = (secret: string, text: string) => createHmac("sha256", secret).update(text).digest("hex");
const seconds = (ago = 0) => String(Math.floor(Date.now() / 1000) - ago);
const signed = {
  stripe: (secret: string, event: unknown, t = seconds()): Sent => {
    const body = JSON.stringify(event);
    return { body, headers: { "stripe-signature": `t=${t},v1=${hmac(secret, `${t}.${body}`)}` } };
  },
  github: (secret: string, event: unknown, kind: string, delivery: string = crypto.randomUUID()): Sent => {
    const body = JSON.stringify(event);
    return { body, headers: { "x-hub-signature-256": `sha256=${hmac(secret, body)}`, "x-github-event": kind, "x-github-delivery": delivery } };
  },
  slack: (secret: string, body: string, type = "application/json"): Sent => {
    const t = seconds();
    return { body, headers: { "content-type": type, "x-slack-request-timestamp": t, "x-slack-signature": `v0=${hmac(secret, `v0:${t}:${body}`)}` } };
  },
};

const stripe = { source: "stripe", secretProvisioning: "provider", verifierArtifact: { kind: "preset", preset: "stripe", config: stripeVerifierConfig() } };
const github = { source: "github", secretProvisioning: "integrator", verifierArtifact: { kind: "preset", preset: "github", config: githubVerifierConfig() } };
const slack = { source: "slack", verifierArtifact: { kind: "config", config: webhookProviderConfigs.slack.config(), handshake: { matchPath: "type", matchValue: "url_verification", respondPath: "challenge" } } };
const endpoint = (id: string, source: object, more: object = {}) => ({ id, filePath: "src/hooks.ts", exportName: id, ...source, ...more });
const task = (endpointId: string, id: string, filter?: string) => ({ endpointId, target: { type: "task", id, taskId: id, ...(filter ? { filter } : {}) } });

/** A project with these addresses, and who listens to them. */
async function hooks(endpoints: Json[], subscribers: Json[] = [], tasks: string[] = []) {
  const w = await startWorker([]);
  const list = (ids: string[]) => ids.map((id) => ({ id, ...(id === "agent" ? { triggerSource: "agent" } : {}) }));
  const names = [...new Set(["waits", ...tasks, ...subscribers.map((s) => s.target.taskId ?? s.target.taskIdentifier)])];
  await w.register(list(names), undefined, { webhookEndpoints: endpoints, webhookSubscribers: subscribers });
  const api = (method: string, path: string, body?: unknown, key = w.key) => call(method, `/api/v1/webhooks${path}`, key, body);
  const urls = new Map<string, string>();
  const url = async (id: string) => {
    if (!urls.has(id)) urls.set(id, (await api("GET", `/endpoints/${id}`)).body.url);
    return urls.get(id)!;
  };
  const secret = async (id: string, value = "whsec_contract", more: object = {}) => {
    const { status, body } = await api("PUT", `/endpoints/${id}/secret`, { secret: value, ...more });
    expect({ status, body }).toMatchObject({ status: 200, body: { secretSet: true } });
    return value;
  };
  const request = async (address: string, init: RequestInit) => {
    // The address names the machine as a browser sees it.
    const at = new URL(address);
    const res = await fetch(new URL(at.pathname + at.search, a.url), init);
    const text = await res.text();
    return { status: res.status, type: res.headers.get("content-type"), allow: res.headers.get("allow"), body: text.startsWith("{") ? JSON.parse(text) : text };
  };
  const send = async (id: string, sent: Sent) => request(await url(id), { method: "POST", body: sent.body, headers: { "content-type": "application/json", ...sent.headers } });
  /** Sends one that must be taken, and gives its delivery once it is settled. */
  const deliver = async (id: string, sent: Sent) => {
    const answer = await send(id, sent);
    const delivery = answer.body.deliveryId as string;
    // Bun writes the matchers of toMatchObject into what it is given.
    expect(answer).toMatchObject({ status: 200, body: { received: true, deliveryId: expect.stringMatching(/^whd_/) } });
    return settled(delivery);
  };
  const settled = async (id: string) =>
    (await until(() => api("GET", `/deliveries/${id}`), ({ status, body }) => status === 200 && !["pending", "processing"].includes(body.status), 30_000)).body as Json;
  return { ...w, api, url, secret, request, send, deliver, settled };
}

/** What a delivery says, without what differs each time. */
const shown = (d: Json) => ({ status: d.status, isTest: d.isTest, error: d.error, filterReason: d.filterReason, targets: d.targets.map((t: Json) => ({ ...t, runId: t.runId && "run", sessionId: t.sessionId && "session" })) });

it("an address says what it is, and is turned off and on", async () => {
  const h = await hooks([endpoint("shop", stripe, { metadata: { team: "money" }, setupPrompt: "Open Developers > Webhooks." }), endpoint("code", github), endpoint("lonely", slack)], [task("shop", "paid", "event.type == 'invoice.paid'"), task("shop", "every")]);
  const { body: listed } = await h.api("GET", "/endpoints");
  const object = (declaredId: string, source: string, secretProvisioning: string) => ({
    id: expect.stringMatching(/^wh_[a-z0-9]+$/), declaredId, source, status: "active", secretProvisioning, secretSet: false, tenantId: null, externalRef: null,
    url: expect.stringMatching(/^http:\/\/[^/]+\/webhooks\/v1\/ingest\/[A-Za-z0-9_-]{22}$/), createdAt: expect.stringMatching(/Z$/), updatedAt: expect.stringMatching(/Z$/),
  });
  expect(listed).toEqual({ data: [object("code", "github", "integrator"), object("lonely", "slack", "either"), object("shop", "stripe", "provider")] });
  expect((await h.api("GET", "/endpoints?filter[webhook]=shop,none")).body.data.map((e: Json) => e.declaredId)).toEqual(["shop"]);

  const { status, body: shop } = await h.api("GET", "/endpoints/shop");
  expect(status).toBe(200);
  const { setupPrompt, subscribers, ...rest } = shop;
  expect(rest).toEqual(listed.data[2]);
  expect(subscribers).toEqual([{ id: "paid", type: "task", taskId: "paid", filter: "event.type == 'invoice.paid'" }, { id: "every", type: "task", taskId: "every", filter: null }]);
  const plain = (text: string, e: Json) => text.replaceAll(h.projectRef, "proj_ref").replaceAll(e.id, "wh_id").replaceAll(e.id.toUpperCase().replace("WH_", "WH_"), "WH_ID").replaceAll(e.url, "URL").replaceAll(/https?:\/\/[^/\s]+(?=[/\s])/g, "ORIGIN").replaceAll(/\/orgs\/[^/]+\/projects\/[^/]+/g, "/orgs/o/projects/p");
  expect(plain(setupPrompt, shop)).toMatchSnapshot();
  expect((await h.api("GET", `/endpoints/${shop.id}`)).body).toEqual(shop);
  const { body: lonely } = await h.api("GET", "/endpoints/lonely");
  expect(plain(lonely.setupPrompt, lonely)).toMatchSnapshot();

  expect((await h.api("POST", "/endpoints/shop/disable")).body).toMatchObject({ id: shop.id, status: "inactive", subscribers });
  expect(await h.send("shop", signed.stripe("x", { id: "evt_0" }))).toMatchObject({ status: 404, body: { error: "Not found" } });
  expect(await h.request(shop.url, { method: "HEAD" })).toMatchObject({ status: 404 });
  // The same code told again leaves alone what a person turned off.
  await h.register([{ id: "paid" }], undefined, { webhookEndpoints: [endpoint("shop", stripe)], webhookSubscribers: [task("shop", "paid")] });
  expect((await h.api("GET", "/endpoints")).body.data.map((e: Json) => [e.declaredId, e.status])).toEqual([["code", "inactive"], ["lonely", "inactive"], ["shop", "inactive"]]);
  expect((await h.api("POST", `/endpoints/${shop.id}/enable`)).body).toMatchObject({ id: shop.id, status: "active", url: shop.url });
  await h.register([{ id: "paid" }], undefined, { webhookEndpoints: [endpoint("code", github)] });
  expect((await h.api("GET", "/endpoints")).body.data.map((e: Json) => [e.declaredId, e.status])).toEqual([["code", "active"], ["lonely", "inactive"], ["shop", "inactive"]]);
  // One who does not know of webhooks changes nothing.
  await h.register([{ id: "paid" }]);
  expect((await h.api("GET", "/endpoints/code")).body.status).toBe("active");
  for (const [method, path] of [["GET", ""], ["POST", "/disable"], ["POST", "/enable"], ["POST", "/rotate-secret"]]) expect(await h.api(method!, `/endpoints/none${path}`)).toEqual({ status: 404, body: { error: "Not found" } });
  expect(await h.api("PUT", "/endpoints/none/secret", { secret: "s" })).toEqual({ status: 404, body: { error: "Not found" } });
});

it("code whose addresses make no sense is refused", async () => {
  const w = await startWorker([]);
  const said = async (webhookEndpoints: Json[], webhookSubscribers: Json[] = []) => {
    const { status, body } = await w.offer([{ id: "known" }], undefined, { webhookEndpoints, webhookSubscribers });
    return { status, error: body.error };
  };
  const shop = endpoint("shop", stripe);
  expect([
    await said([shop, shop]),
    await said([endpoint("wh_mine", stripe)]),
    await said([endpoint("path", { source: "custom", verifierArtifact: { kind: "config", config: { scheme: "url-secret", placement: "path", paramName: "key" } } })]),
    await said([shop], [task("other", "known")]),
    await said([shop], [task("shop", "known"), task("shop", "known")]),
    await said([shop], [task("shop", "unknown")]),
    await said([shop], [task("shop", "known", "event.type = 'a'")]),
    await said([shop], [task("shop", "known", "type == 'a'")]),
    await said([shop], Array.from({ length: 26 }, (_, i) => ({ endpointId: "shop", target: { type: "task", id: `s${i}`, taskId: "known" } }))),
  ]).toMatchSnapshot();
});

it("a signed event starts a run once, and an unsigned one does nothing", async () => {
  const h = await hooks([endpoint("shop", stripe, { metadata: { team: "money" } })], [task("shop", "paid")]);
  const event = { id: "evt_1", object: "event", type: "invoice.paid", data: { object: { total: 1200, customer: "cus_1" } } };
  const bad = { status: 400, body: { error: "Bad request" } };
  expect(await h.send("shop", signed.stripe("whsec_contract", event))).toMatchObject(bad);
  await h.secret("shop");
  expect((await h.api("GET", "/endpoints/shop")).body.secretSet).toBe(true);
  expect(await h.send("shop", signed.stripe("whsec_other", event))).toMatchObject(bad);
  expect(await h.send("shop", { ...signed.stripe("whsec_contract", event), body: JSON.stringify({ ...event, id: "evt_2" }) })).toMatchObject(bad);
  expect(await h.send("shop", signed.stripe("whsec_contract", event, seconds(400)))).toMatchObject(bad);
  expect(await h.send("shop", { body: JSON.stringify(event), headers: {} })).toMatchObject(bad);
  expect((await h.api("GET", "/deliveries")).body.data).toEqual([]);

  const sent = signed.stripe("whsec_contract", event);
  sent.headers = { ...sent.headers, "x-extra": "1", authorization: "Bearer hidden", cookie: "a=b" };
  const first = await h.deliver("shop", sent);
  const at = (await h.api("GET", "/endpoints/shop")).body;
  expect(first).toEqual({
    id: expect.stringMatching(/^whd_[0-9a-z]{26}$/), endpoint: { id: at.id, declaredId: "shop" }, status: "succeeded", externalDeliveryId: "evt_1", isTest: false, createdAt: expect.stringMatching(/Z$/), processedAt: expect.stringMatching(/Z$/),
    idempotencyKey: "evt_1", event, headers: expect.objectContaining({ "stripe-signature": sent.headers["stripe-signature"], "x-extra": "1", "content-type": "application/json" }),
    rawBodyHash: new Bun.CryptoHasher("sha256").update(sent.body).digest("hex"), error: null, filterReason: null,
    targets: [{ id: "paid", type: "task", status: "succeeded", reason: null, error: null, runId: expect.stringMatching(/^run_/), sessionId: null, waiters: null }], updatedAt: expect.stringMatching(/Z$/),
  });
  expect(Object.keys(first.headers)).not.toContain("authorization");
  expect(Object.keys(first.headers)).not.toContain("cookie");
  const run = await h.read(first.targets[0].runId);
  expect(run).toMatchObject({ taskIdentifier: "paid", metadata: { team: "money" }, payload: { event, headers: { "x-extra": "1" }, endpoint: { id: at.id, declaredId: "shop", metadata: { team: "money" } } }, triggerFunction: "trigger" });
  expect(run.tags.map((tag: string) => tag.replace(/endpoint:.*/, "endpoint"))).toEqual(["webhook:endpoint", "webhook:source:stripe"]);
  expect(run.idempotencyKey).toEndWith(":evt_1");

  // The provider sends it again, with a signature of the moment.
  expect((await h.send("shop", signed.stripe("whsec_contract", event, seconds(5)))).body).toEqual({ received: true, deliveryId: first.id });
  const second = await h.deliver("shop", { ...signed.stripe("whsec_contract", { ...event, id: "evt_3" }), headers: { ...signed.stripe("whsec_contract", { ...event, id: "evt_3" }).headers, "x-trigger-test": "1" } });
  expect(second.isTest).toBe(true);

  const list = async (query: string) => (await h.api("GET", `/deliveries${query}`)).body;
  const { idempotencyKey: _k, event: _e, headers: _h, rawBodyHash: _r, error: _x, filterReason: _f, targets: _t, updatedAt: _u, ...short } = first;
  const all = await until(() => list(""), (body) => body.data.length === 2 && body.data.every((d: Json) => d.status === "succeeded"));
  expect(all).toEqual({ data: [expect.objectContaining({ id: second.id, isTest: true }), short], pagination: {} });
  const { data, pagination } = await list("?page[size]=1");
  expect(data.map((d: Json) => d.id)).toEqual([second.id]);
  expect((await list(`?page[size]=1&page[after]=${encodeURIComponent(pagination.next)}`)).data.map((d: Json) => d.id)).toEqual([first.id]);
  expect((await list("?filter[status]=failed,filtered")).data).toEqual([]);
  expect((await list(`?filter[endpoint]=${at.id}&filter[period]=1h`)).data).toHaveLength(2);
  expect((await list("?filter[endpoint]=none")).data).toEqual([]);
  expect((await list(`?filter[to]=${Date.now() - 3_600_000}`)).data).toEqual([]);
  expect(await h.api("GET", "/deliveries?filter[status]=lost")).toMatchObject({ status: 400 });
  expect(await h.api("GET", "/deliveries/whd_none")).toEqual({ status: 404, body: { error: "Not found" } });
});

it("a new secret may leave the old one good for a while", async () => {
  const h = await hooks([endpoint("code", github)], [task("code", "push")]);
  const ok = async (secret: string) => (await h.send("code", signed.github(secret, { n: 1 }, "push"))).status;
  await h.secret("code", "first");
  expect(await ok("first")).toBe(200);
  const { status, body } = await h.api("POST", "/endpoints/code/rotate-secret", { previousSecretTtlSeconds: 60 });
  expect(status).toBe(200);
  expect(body).toEqual({ id: expect.stringMatching(/^wh_/), secretSet: true, secret: expect.stringMatching(/^whsec_[0-9a-f]{64}$/), previousSecretExpiresAt: expect.stringMatching(/Z$/) });
  expect(Date.parse(body.previousSecretExpiresAt) - Date.now()).toBeWithin(50_000, 61_000);
  expect([await ok("first"), await ok(body.secret)]).toEqual([200, 200]);
  const next = await h.api("POST", "/endpoints/code/rotate-secret");
  expect(Object.keys(next.body).toSorted()).toEqual(["id", "secret", "secretSet"]);
  expect([await ok("first"), await ok(body.secret), await ok(next.body.secret)]).toEqual([400, 400, 200]);
  for (const wrong of [{ secret: "  " }, {}, { secret: "s", previousSecretTtlSeconds: 604_801 }]) expect((await h.api("PUT", "/endpoints/code/secret", wrong)).status).toBe(400);
  expect((await h.api("POST", "/endpoints/code/rotate-secret", { previousSecretTtlSeconds: -1 })).status).toBe(400);
});

it("a provider that asks whose address it is gets its answer", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
  const discord = { source: "discord", secretProvisioning: "provider", verifierArtifact: { kind: "preset", preset: "discord", config: discordVerifierConfig(), handshake: { matchPath: "type", matchValue: "0", respondStatus: 204 }, response: { acceptedStatus: 204, rejectedStatus: 401 } } };
  const whatsapp = { source: "whatsapp", verifierArtifact: { ...github.verifierArtifact, getHandshake: { matchParam: "hub.mode", matchValue: "subscribe", tokenParam: "hub.verify_token", challengeParam: "hub.challenge" } } };
  const notion = { source: "notion", verifierArtifact: { ...github.verifierArtifact, secretCapture: { bodyPath: "verification_token" } } };
  const custom = { source: "custom", verifierArtifact: { kind: "config", config: { scheme: "shared-secret", placement: "header", fieldName: "x-token" }, response: { acceptedBody: "empty" } } };
  const query = { source: "custom", verifierArtifact: { kind: "config", config: { scheme: "url-secret", placement: "query", paramName: "key" } } };
  const h = await hooks([endpoint("chat", slack), endpoint("discord", discord), endpoint("meta", whatsapp), endpoint("notion", notion), endpoint("own", custom), endpoint("link", query)]);
  for (const id of ["chat", "own", "link"]) await h.secret(id);
  await h.secret("discord", raw);

  const slackSays = (body: string, type?: string) => h.send("chat", signed.slack("whsec_contract", body, type));
  expect(await slackSays(JSON.stringify({ type: "url_verification", challenge: "3eZbrw1a", token: "t" }))).toMatchObject({ status: 200, type: expect.stringMatching(/^text\/plain/), body: "3eZbrw1a" });
  // Buttons come as a form with the event inside, and commands as the form itself.
  const pressed = await slackSays(new URLSearchParams({ payload: JSON.stringify({ type: "block_actions", user: { id: "U1" } }) }).toString(), "application/x-www-form-urlencoded");
  expect((await h.settled(pressed.body.deliveryId)).event).toEqual({ type: "block_actions", user: { id: "U1" } });
  const command = await slackSays("command=%2Fdeploy&text=now&text=please", "application/x-www-form-urlencoded");
  expect(await h.settled(command.body.deliveryId)).toMatchObject({ event: { command: "/deploy", text: ["now", "please"] }, status: "filtered", filterReason: "the endpoint has no subscribers", targets: [] });

  const discordSays = (event: object, by = privateKey) => {
    const body = JSON.stringify(event);
    const t = seconds();
    return h.send("discord", { body, headers: { "x-signature-timestamp": t, "x-signature-ed25519": sign(null, Buffer.from(t + body), by).toString("hex") } });
  };
  expect(await discordSays({ type: 0 })).toMatchObject({ status: 204, body: "" });
  expect(await discordSays({ type: 1, event: { type: "APPLICATION_AUTHORIZED" } })).toMatchObject({ status: 204, body: "" });
  expect(await discordSays({ type: 0 }, generateKeyPairSync("ed25519").privateKey)).toMatchObject({ status: 401, body: { error: "Bad request" } });
  expect(await h.api("POST", "/endpoints/discord/rotate-secret")).toEqual({ status: 400, body: { error: "Cannot generate a secret for an asymmetric endpoint; set its public key instead." } });

  const meta = await h.url("meta");
  // No token was made for it, so nobody can know it.
  expect(await h.request(`${meta}?hub.mode=subscribe&hub.verify_token=x&hub.challenge=77`, {})).toMatchObject({ status: 400 });
  expect(await h.request(await h.url("chat"), {})).toMatchObject({ status: 405, allow: "POST", body: { error: "Method not allowed" } });
  expect(await h.request(await h.url("chat"), { method: "DELETE" })).toMatchObject({ status: 405, allow: "HEAD, POST" });
  expect(await h.request(meta, { method: "PUT", body: "{}" })).toMatchObject({ status: 405, allow: "GET, HEAD, POST" });
  expect(await h.request(meta, { method: "HEAD" })).toMatchObject({ status: 200, body: "" });

  const notionSays = { body: JSON.stringify({ verification_token: "secret_from_notion" }), headers: {} };
  expect(await h.send("notion", notionSays)).toMatchObject({ status: 200, body: "" });
  expect((await h.api("GET", "/endpoints/notion")).body.secretSet).toBe(true);
  expect((await h.send("notion", signed.github("secret_from_notion", { n: 1 }, "page"))).status).toBe(200);
  expect((await h.send("notion", { ...notionSays, body: JSON.stringify({ verification_token: "another" }) })).status).toBe(400);

  const own = { body: JSON.stringify({ n: 1 }), headers: { "x-token": "whsec_contract" } };
  expect(await h.send("own", own)).toMatchObject({ status: 200, type: expect.stringMatching(/^text\/plain/), body: "" });
  const kept = (await until(() => h.api("GET", "/deliveries?filter[endpoint]=own"), ({ body }) => body.data.length === 1)).body.data[0];
  expect(Object.keys((await h.settled(kept.id)).headers)).not.toContain("x-token");
  const link = await h.url("link");
  const post = { method: "POST", body: "{}", headers: { "content-type": "application/json" } };
  expect([(await h.request(`${link}?key=whsec_contract`, post)).status, (await h.request(`${link}?key=no`, post)).status]).toEqual([200, 400]);
  expect((await h.request(`${link}?key=whsec_contract`, { ...post, body: "not json" })).status).toBe(200);
  expect(await h.request(link.replace(/[^/]+$/, "AAAAAAAAAAAAAAAAAAAAAA"), post)).toMatchObject({ status: 404, body: { error: "Not found" } });
  expect((await h.request(`${link}?key=whsec_contract`, { ...post, body: JSON.stringify("x".repeat(1024 * 1024)) })).status).toBe(413);
});

it("each listener takes what its filter lets through", async () => {
  const event = (n: number, more: object = {}) => ({ action: "opened", number: n, draft: false, title: "Fix the bug", labels: [{ name: "bug" }, { name: "p1" }], user: { login: "ana" }, head: { ref: "a" }, base: { ref: "main" }, ...more });
  const passing = [
    "event.action == 'opened' && event.number > 0", "event.number in [1, 2, 3]", "event.action not in ['closed']", "header.x-github-event == 'pull_request'", "event.labels any (name == 'p1')", "event.labels all (name != 'wip')",
    "event.title startsWith 'Fix' && event.title contains 'the' && event.title endsWith 'bug'", "event.missing == null", "event.head.ref != event.base.ref", "webhook.source == 'github' && webhook.id == 'code'", "(event.draft == true || event.number <= 1) && event.user.login == 'ana'",
  ];
  const failing = ["event.action == 'closed'", "event.number >= 2", "event.labels any (name == 'wip')", "event.labels all (name == 'p1')", "event.action == 'closed' || event.number < 1", "event.user.name == 'ana'", "event.action in ['closed', 'edited']", "event.missing any (name == 'x')"];
  const all = [...passing, ...failing].map((filter, i) => ({ endpointId: "code", target: { type: "task", id: `s${i}`, taskId: "one", filter } }));
  const h = await hooks([endpoint("code", github)], [...all, { endpointId: "code", target: { type: "task", id: "two", taskId: "two", filter: "event.number == 2" } }], ["one"]);
  const secret = await h.secret("code");
  const some = await h.deliver("code", signed.github(secret, event(1), "pull_request", "d-1"));
  expect(shown(some)).toMatchSnapshot();
  // One key for the event at this address: listeners of one task share the run.
  expect(new Set(some.targets.filter((t: Json) => t.runId).map((t: Json) => t.runId)).size).toBe(1);
  const none = await h.deliver("code", signed.github(secret, { zen: "Keep it simple" }, "ping", "d-2"));
  expect(shown(none)).toMatchSnapshot();

  // Sent again by a person: to those who would take it now, or to one that would not.
  const again = await h.api("POST", `/deliveries/${some.id}/replay`);
  expect(again).toEqual({ status: 200, body: { deliveryId: expect.stringMatching(/^whd_/), replayedFrom: some.id } });
  const replayed = await h.settled(again.body.deliveryId);
  expect(shown(replayed)).toEqual(shown(some));
  expect(replayed).toMatchObject({ externalDeliveryId: "d-1", event: some.event, rawBodyHash: some.rawBodyHash });
  expect(replayed.idempotencyKey).toStartWith("replay:");
  expect(replayed.targets[0].runId).not.toBe(some.targets[0].runId);
  const one = await h.settled((await h.api("POST", `/deliveries/${some.id}/replay?targetId=two`)).body.deliveryId);
  expect(shown(one)).toEqual({ status: "succeeded", isTest: false, error: null, filterReason: null, targets: [{ id: "two", type: "task", status: "succeeded", reason: null, error: null, runId: "run", sessionId: null, waiters: null }] });
  expect(await h.api("POST", `/deliveries/${some.id}/replay?targetId=none`)).toEqual({ status: 404, body: { error: 'The endpoint has no subscriber "none".' } });
  expect(await h.api("POST", "/deliveries/whd_none/replay")).toEqual({ status: 404, body: { error: "Not found" } });
});

it("an agent gets the events of one key in one conversation", async () => {
  const session = (id: string, more: object) => ({ endpointId: "shop", target: { type: "session", id: `agent:${id}`, taskIdentifier: "agent", keyTemplate: "{body.data.customer}", deliverAs: "action", actionType: "order", ...more } });
  const h = await hooks([endpoint("shop", stripe)], [session("orders", { filter: "event.type != 'talk'", startOn: "event.type == 'order.created'" }), session("talk", { deliverAs: "message", connectorId: "talk", filter: "event.type == 'talk'" })]);
  const secret = await h.secret("shop");
  const say = (id: string, type: string, customer: string | null = "cus_1") => h.deliver("shop", signed.stripe(secret, { id, type, data: { customer } }));
  expect(shown(await say("e0", "order.paid"))).toMatchSnapshot();
  const made = await say("e1", "order.created");
  expect(shown(made)).toMatchSnapshot();
  const next = await say("e2", "order.paid");
  expect(next.targets[0]).toMatchObject({ status: "succeeded", runId: made.targets[0].runId, sessionId: made.targets[0].sessionId });
  await say("e3", "talk");
  expect(shown(await say("e4", "order.created", null))).toMatchSnapshot();
  expect(shown(await say("e5", "order.created", "session_x"))).toMatchSnapshot();
  const { body } = await call("GET", "/api/v1/sessions/cus_1", h.key);
  expect(body).toMatchObject({ id: made.targets[0].sessionId, externalId: "cus_1", type: "chat.agent", taskIdentifier: "agent", currentRunId: made.targets[0].runId });
  expect((await h.read(made.targets[0].runId)).payload).toMatchObject({ chatId: "cus_1", trigger: "preload", messages: [] });
  const { records } = (await call("GET", "/realtime/v1/sessions/cus_1/in/records", h.key)).body;
  const heard = records.map((r: Json) => (typeof r.data === "string" ? JSON.parse(r.data) : r.data)).map((r: Json) => JSON.parse(JSON.stringify(r, (key, value) => (key === "headers" ? undefined : key === "deliveryId" || (key === "id" && String(value).startsWith("wh_")) ? "id" : value))));
  expect(heard).toMatchSnapshot();
});

it("a run waits for the event it expects", async () => {
  const h = await hooks([endpoint("code", github), endpoint("off", github)], []);
  const secret = await h.secret("code");
  const waiter = (body: object, id = "code") => h.api("POST", `/endpoints/${id}/waiters`, body);
  const token = async (id: string) => (await call("GET", `/api/v1/waitpoints/tokens/${id}`, h.key)).body;
  const pr = (number: number, action: string) => signed.github(secret, { action, number }, "pull_request");

  const { status, body: made } = await waiter({ match: { "event.number": 7, "header.x-github-event": "pull_request" }, filter: "event.action == 'closed'", timeout: "1h", tags: ["review"] });
  expect(status).toBe(200);
  expect(made).toEqual({ id: expect.stringMatching(/^waitpoint_/), expiresAt: expect.stringMatching(/Z$/), isCached: false });
  expect(Date.parse(made.expiresAt) - Date.now()).toBeWithin(3_500_000, 3_601_000);
  expect(await token(made.id)).toMatchObject({ status: "WAITING", tags: expect.arrayContaining(["review"]) });
  expect((await token(made.id)).tags.toSorted()).toMatchSnapshot();

  const run = await h.trigger("waits");
  await h.begin(run);
  const blocked = await call("POST", `/engine/v1/runs/${run}/waitpoints/tokens/${made.id}/wait`, h.key);
  expect(blocked).toEqual({ status: 200, body: { success: true } });

  expect(shown(await h.deliver("code", pr(7, "opened")))).toMatchSnapshot();
  expect(shown(await h.deliver("code", pr(8, "closed")))).toMatchSnapshot();
  const closed = await h.deliver("code", pr(7, "closed"));
  expect(shown(closed)).toMatchSnapshot();
  const ended = await until(() => token(made.id), (t) => t.status !== "WAITING");
  expect(ended.status).toBe("COMPLETED");
  const output = typeof ended.output === "string" ? JSON.parse(ended.output) : ended.output;
  expect(output).toEqual({ event: { action: "closed", number: 7 }, headers: expect.objectContaining({ "x-github-event": "pull_request" }), deliveryId: closed.id, endpoint: { id: closed.endpoint.id, declaredId: "code", metadata: {} } });
  await until(() => h.latest(run), (e) => e.snapshot.executionStatus === "EXECUTING");
  // It was let go: the same event later finds nobody.
  expect(shown(await h.deliver("code", pr(7, "closed")))).toMatchSnapshot();
  expect(await h.api("POST", `/waiters/${made.id}/cancel`)).toEqual({ status: 200, body: { cancelled: false, reason: "too_late", deliveryId: closed.id } });

  const key = crypto.randomUUID();
  const one = await waiter({ match: { "event.number": 9 }, idempotencyKey: key });
  expect((await waiter({ match: { "event.number": 9 }, idempotencyKey: key })).body).toEqual({ ...one.body, isCached: true });
  expect((await waiter({ match: { "event.number": 10 }, idempotencyKey: key }))).toMatchSnapshot();
  const two = await waiter({ match: { "event.number": 9 } });
  expect(shown(await h.deliver("code", pr(9, "opened")))).toMatchSnapshot();
  expect([(await token(one.body.id)).status, (await token(two.body.id)).status]).toEqual(["COMPLETED", "COMPLETED"]);

  const gone = await waiter({ match: { "event.number": 11 } });
  expect(await h.api("POST", `/waiters/${gone.body.id}/cancel`)).toEqual({ status: 200, body: { cancelled: true } });
  const cancelled = await token(gone.body.id);
  expect({ status: cancelled.status, output: cancelled.output, error: cancelled.outputIsError ?? cancelled.error }).toMatchSnapshot();
  expect(await h.api("POST", `/waiters/${gone.body.id}/cancel`)).toEqual({ status: 200, body: { cancelled: true } });
  expect(await h.api("POST", "/waiters/waitpoint_none/cancel")).toEqual({ status: 404, body: { error: "Waiter not found" } });
  expect(shown(await h.deliver("code", pr(11, "opened")))).toMatchSnapshot();

  expect([
    await waiter({ match: { number: 1 } }), await waiter({ match: { "body.number": 1 } }), await waiter({ match: { event: 1 } }), await waiter({ match: { "webhook.nope": "a" } }), await waiter({ match: { "event..a": 1 } }),
    await waiter({ match: Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`event.a${n}`, n])) }), await waiter({ filter: "event.a = 1" }), await waiter({ timeout: "soon" }), await waiter({ timeout: "91d" }), await waiter({ timeout: new Date(0).toISOString() }),
    await waiter({ tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }), await waiter({ endpoint: { tenantId: "t" } }), await waiter({}, "none"),
  ]).toMatchSnapshot();
});

it("a waiter with an address of its own takes only what comes there", async () => {
  const h = await hooks([endpoint("code", github)], [task("code", "all")]);
  const secret = await h.secret("code");
  const { body: made } = await h.api("POST", "/endpoints/code/waiters", {});
  expect(made.url).toMatch(new RegExp(`^${(await h.url("code")).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/w/${made.id}\\.[0-9a-f]{24}$`));
  const post = (url: string, sent: Sent) => h.request(url, { method: "POST", body: sent.body, headers: { "content-type": "application/json", ...sent.headers } });
  const usual = await h.deliver("code", signed.github(secret, { n: 1 }, "push", "same"));
  expect(shown(usual)).toMatchSnapshot();
  expect((await post(made.url, signed.github("wrong", { n: 2 }, "push"))).status).toBe(400);
  expect(await post(made.url.replace(/.{4}$/, "0000"), signed.github(secret, { n: 2 }, "push"))).toMatchObject({ status: 404, body: { error: "Not found" } });
  const answer = await post(made.url, signed.github(secret, { n: 2 }, "push", "same"));
  expect(answer).toMatchObject({ status: 200, body: { received: true } });
  expect(answer.body.deliveryId).not.toBe(usual.id);
  expect(shown(await h.settled(answer.body.deliveryId))).toMatchSnapshot();
  expect((await call("GET", `/api/v1/waitpoints/tokens/${made.id}`, h.key)).body.status).toBe("COMPLETED");
  const late = await post(made.url, signed.github(secret, { n: 3 }, "push", "late"));
  expect(late.status).toBe(200);
  expect(shown(await h.settled(late.body.deliveryId))).toMatchSnapshot();
});
