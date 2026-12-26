// What is too big for a request goes to a store of files, straight from the SDK with an address the server signs. The official
// server's own store must be reachable by the name it gives, `minio` (official/up.sh says how).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { configure, runs, tasks } from "@trigger.dev/sdk";
import { serializeTranscriptSnapshot } from "@trigger.dev/core/v3";
import { startDev } from "./dev.ts";
import { TARGET, account } from "./target.ts";
import { call, must, startWorker } from "./worker.ts";

const { devKey } = account();
let dev: Awaited<ReturnType<typeof startDev>>;
beforeAll(async () => {
  configure({ baseURL: TARGET.url, accessToken: devKey });
  dev = await startDev();
}, 70_000);
afterAll(() => dev?.stop());
const it = (name: string, body: () => Promise<void>) => test.concurrent(name, body, 60_000);

const upload = async (key: string, path: string) => must(call("PUT", `/api/v2/packets/${encodeURIComponent(path)}`, key)) as Promise<{ presignedUrl: string; storagePath: string }>;
const keep = async (url: string, body: string, type = "application/json") => expect((await fetch(url, { method: "PUT", body, headers: { "content-type": type } })).status).toBe(200);

it("a payload and an output of 5 MB pass through the SDK", async () => {
  const big = { text: "é".repeat(2_500_000), list: [1, 2, 3] };
  const { id, publicAccessToken } = await tasks.trigger("echo", big);
  const run = await runs.poll(id, { pollIntervalMs: 250 });
  expect(run.status).toBe("COMPLETED");
  expect(run.output.echoed.text.length).toBe(2_500_000);
  expect(run.output.echoed).toEqual(big);
  expect((run.payload as unknown as typeof big).list).toEqual([1, 2, 3]);

  // Without the SDK, a run says where they are.
  const raw = await must(call("GET", `/api/v3/runs/${id}`, devKey));
  expect(Object.keys(raw)).not.toContain("output");
  expect(Object.keys(raw)).not.toContain("payload");
  expect(await (await fetch(raw.outputPresignedUrl)).json()).toMatchObject({ json: { echoed: big } });
  // So does the page that follows it, with the token of the run alone.
  for (const field of ["payload", "output"]) {
    const { presignedUrl } = await must(call("GET", `/api/v1/runs/${id}/packets/${field}`, publicAccessToken));
    expect((await fetch(presignedUrl)).status).toBe(200);
  }
  expect((await call("GET", `/api/v1/runs/${id}/packets/other`, devKey)).status).toBeOneOf([400, 404]);
  const small = await tasks.trigger("echo", 1);
  expect((await call("GET", `/api/v1/runs/${small.id}/packets/payload`, devKey)).status).toBe(404);
});

it("a task waits for a child whose output is big", async () => {
  const run = await runs.poll((await tasks.trigger("parent", { value: "x".repeat(700_000) })).id, { pollIntervalMs: 250 });
  expect(run.status).toBe("COMPLETED");
  expect(run.output.child.echoed.value.length).toBe(700_000);
});

it("a file is sent and read with an address, and only by its own environment", async () => {
  const [mine, theirs] = await Promise.all([startWorker([{ id: "a" }]), startWorker([{ id: "a" }])]);
  const { presignedUrl, storagePath } = await upload(mine.key, "some/where.json");
  expect(storagePath).toEndWith("some/where.json");
  await keep(presignedUrl, '{"a":1}');
  const read = (key: string, pointer: string) => call("GET", `/api/v1/packets/${encodeURIComponent(pointer)}`, key);
  const found = await read(mine.key, storagePath);
  expect({ status: found.status, keys: Object.keys(found.body) }).toEqual({ status: 200, keys: ["presignedUrl"] });
  expect(await (await fetch(found.body.presignedUrl)).json()).toEqual({ a: 1 });

  // By a proxy that turns `%2F` into `/`, it is the same file.
  const plain = await must(call("GET", `/api/v1/packets/${storagePath}`, mine.key));
  expect(await (await fetch(plain.presignedUrl)).json()).toEqual({ a: 1 });
  expect((await must(call("PUT", "/api/v2/packets/some/where.json", mine.key))).storagePath).toBe(storagePath);
  expect((await call("GET", `/api/v1/packets/${storagePath}`, theirs.key)).status).toBe(403);

  // An address opens that one file, one way, for a while.
  const address: string = found.body.presignedUrl;
  const altered = [address.replace("where.json", "other.json"), address.slice(0, -4) + "0000", address.replace(/(method|x-id)=(GET|GetObject)/, "$1=PUT"), address.replace(/(expires|X-Amz-Expires)=(\d+)/, "$1=9$2")].filter((url) => url !== address);
  expect(altered.length).toBeGreaterThanOrEqual(3);
  for (const url of altered) expect({ url, status: (await fetch(url)).status }).toEqual({ url, status: 403 });
  expect((await fetch(address, { method: "PUT", body: "{}" })).status).toBe(403);
  expect(await (await fetch(address)).json()).toEqual({ a: 1 });

  // Another may sign neither that name nor the way around it, and one it asks by a bare name is its own.
  for (const pointer of [storagePath, storagePath.replace("some/", "some/../some/")]) expect((await read(theirs.key, pointer)).status).toBeOneOf([400, 403]);
  expect((await call("PUT", `/api/v2/packets/${encodeURIComponent(storagePath)}`, theirs.key)).status).not.toBe(500);
  // A strange name is refused. A proxy in front may tidy it first (Azure's does), and then it is a plain name of the caller's own.
  const own = storagePath.slice(0, -"some/where.json".length);
  for (const pointer of ["a//b", "/a", "a/./b", "a\\b", "a/%2e%2e/b", "a/../../b"]) {
    const { status, body } = await call("PUT", `/api/v2/packets/${encodeURIComponent(pointer)}`, mine.key);
    expect({ pointer, safe: status >= 400 || (TARGET.url.startsWith("https:") && [`${own}a`, `${own}a/b`].includes(body.storagePath)) }).toEqual({ pointer, safe: true });
  }
  expect((await read("tr_dev_nobody", "a")).status).toBe(401);

  // Nor start a run with it: the worker of that run would read it.
  const stored = { payload: storagePath, options: { payloadType: "application/store" } };
  expect((await call("POST", "/api/v1/tasks/a/trigger", mine.key, stored)).status).toBe(200);
  expect(await call("POST", "/api/v1/tasks/a/trigger", theirs.key, stored)).toEqual({ status: 403, body: { error: "Stored payloads require an unrestricted private API key or a payload this credential uploaded" } });
  expect((await call("POST", "/api/v2/tasks/batch", theirs.key, { items: [{ task: "a", ...stored }] })).status).toBe(403);
  const { token } = await must(call("POST", "/api/v1/auth/public-tokens", mine.key, { scopes: ["trigger:tasks:a"] }));
  expect((await call("POST", "/api/v1/tasks/a/trigger", token, stored)).status).toBe(403);
  expect((await call("PUT", "/api/v2/packets/a.json", token)).status).toBe(401);
});

it("a chat keeps its memory in a file, read a page at a time and without the agent's own state", async () => {
  const w = await startWorker([{ id: "chat", triggerSource: "agent" }]);
  const { id, publicAccessToken } = await must(call("POST", "/api/v1/sessions", w.key, { type: "chat.agent", externalId: "c1", taskIdentifier: "chat", triggerConfig: { basePayload: {} } }));
  const pages = (query = "", key = w.key) => call("GET", `/api/v1/sessions/c1/transcript${query}`, key);
  const url = (method: string, named: string, key = w.key) => call(method, `/api/v1/sessions/${named}/snapshot-url`, key);
  expect(await pages()).toEqual({ status: 200, body: { messages: [], state: null } });
  expect(await url("GET", "nope")).toEqual({ status: 404, body: { error: "Not found" } });
  expect((await url("PUT", "c1", publicAccessToken)).status).toBe(401);

  // Longer than what a reader asks for first, so it goes back for the older ones.
  const messages = Array.from({ length: 300 }, (_, n) => ({ id: `m${n}`, role: "user" as const, parts: [{ type: "text" as const, text: `é${n}`.repeat(200) }] }));
  const text = serializeTranscriptSnapshot({ version: 2, savedAt: 1, messages: messages.map((message) => ({ id: message.id, final: true, message })), state: { secret: 1 }, lastOutEventId: "7", lastInEventId: "3" });
  await keep((await must(url("PUT", "c1"))).presignedUrl, text, "application/vnd.trigger.transcript+ndjson");
  // By either name it is the same file.
  expect(await (await fetch((await must(url("GET", id))).presignedUrl)).text()).toBe(text);

  const cursors = { lastOutEventId: "7", lastInEventId: "3" };
  expect((await pages("", publicAccessToken)).status).toBe(401);
  const last = await pages("?limit=2");
  expect(last).toEqual({ status: 200, body: { messages: messages.slice(-2), state: null, cursors, nextCursor: "m298" } });
  expect((await pages("?limit=3&before=m4")).body).toEqual({ messages: messages.slice(1, 4), state: null, cursors, nextCursor: "m1" });
  expect((await pages("?before=m2")).body).toEqual({ messages: messages.slice(0, 2), state: null, cursors });
  expect((await pages()).body.messages).toEqual(messages);
  expect((await pages("?before=gone")).body).toEqual({ messages: [], state: null, cursors });
  for (const limit of ["0", "1001", "x"]) expect((await pages(`?limit=${limit}`)).status).toBe(400);

  // As older SDKs keep it.
  await keep((await must(url("PUT", "c1"))).presignedUrl, JSON.stringify({ version: 1, savedAt: 1, messages: messages.slice(0, 3), lastOutEventId: "1" }));
  expect((await pages("?limit=1")).body).toEqual({ messages: messages.slice(2, 3), state: null, cursors: { lastOutEventId: "1" }, nextCursor: "m2" });
  expect((await call("GET", "/api/v1/sessions/nope/transcript", w.key)).body).toEqual({ error: "Not found" });
});
