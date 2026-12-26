// Sessions: a conversation that outlives the runs that hold it, with a channel to its task and one from it.
//   Against the official server, S2_ENDPOINT=http://<address of its s2 container>/v1: the name it gives is only good inside Docker.
import { expect, test } from "bun:test";
import { TARGET } from "./target.ts";
import { startWorker, until } from "./worker.ts";

const it = (name: string, body: () => Promise<void>) => test.concurrent(name, body, 60_000);
type Reply = { status: number; headers: Headers; text: string; body: any };
type Read = { seq_num: number; timestamp: number; headers?: [string, string][]; body?: string };

/** A project whose agent, `chat`, is played by hand, and calls to its sessions. */
async function chat() {
  const w = await startWorker([{ id: "chat", triggerSource: "agent", retry: { maxAttempts: 1 } }, { id: "other", triggerSource: "agent" }]);
  const send = async (method: string, path: string, body?: unknown, { key = w.key, ...headers }: Record<string, string> = {}): Promise<Reply> => {
    const res = await fetch(new URL(path, TARGET.url), {
      method,
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", ...headers },
    });
    const text = method === "HEAD" ? "" : await res.text();
    return { status: res.status, headers: res.headers, text, body: /^[[{]/.test(text) ? JSON.parse(text) : text };
  };
  const open = async (externalId?: string, more: object = {}, config: object = {}) =>
    send("POST", "/api/v1/sessions", { type: "chat.agent", externalId, taskIdentifier: "chat", ...more, triggerConfig: { basePayload: { chatId: externalId }, ...config } });
  const io = (session: string) => `/realtime/v1/sessions/${encodeURIComponent(session)}`;
  const say = (session: string, n: number, more: object = {}) => send("POST", `${io(session)}/in/append`, { kind: "message", payload: { chatId: session, n, ...more } });
  const records = async (path: string) => (await send("GET", `${path}/records`)).body.records as { data: unknown; id: string; seqNum: number; timestamp: number; headers?: [string, string][] }[];
  /** What a reader gets until the server ends the answer. */
  const read = async (path: string, headers: Record<string, string> = {}) => {
    const answer = await send("GET", path, undefined, { "timeout-seconds": "1", ...headers });
    expect({ status: answer.status, type: answer.headers.get("content-type") }).toEqual({ status: 200, type: expect.stringMatching(/^text\/event-stream/) });
    const got: Read[] = answer.text.split("\n\n").filter((event) => event.includes("event: batch")).flatMap((event) => JSON.parse(event.match(/^data: ?(.*)$/m)![1]!).records);
    // Commands to the stream are for no reader: the SDK skips them.
    return { records: got.filter((record) => record.headers?.[0]?.[0] !== ""), headers: answer.headers };
  };
  /** Writes to a stream as the SDK does from a task: straight to where the server says. */
  const write = async (path: string, sent: { body?: string | Buffer; headers?: [string, string][] }[]) => {
    const { status, headers } = await send("PUT", path);
    expect(status).toBe(202);
    const code = (text: string | Buffer) => Buffer.from(text).toString("base64");
    const res = await fetch(`${process.env.S2_ENDPOINT ?? headers.get("x-s2-endpoint")}/streams/${encodeURIComponent(headers.get("x-s2-stream-name")!)}/records`, {
      method: "POST",
      headers: { authorization: `Bearer ${headers.get("x-s2-access-token")}`, "s2-basin": headers.get("x-s2-basin")!, "content-type": "application/json", "s2-format": "base64" },
      body: JSON.stringify({ records: sent.map(({ body = "", headers }) => ({ body: code(body), headers: headers?.map((pair) => pair.map(code)) })) }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`writing answered ${res.status}: ${text}`);
    return JSON.parse(text) as { start: { seq_num: number }; end: { seq_num: number }; tail: { seq_num: number } };
  };
  const turnEnds = (session: string, answered: number, more: [string, string][] = []) =>
    write(`${io(session)}/out`, [{ headers: [["trigger-control", "turn-complete"], ["session-in-event-id", String(answered)], ...more] }]);
  const session = async (named: string) => (await send("GET", `/api/v1/sessions/${named}`)).body;
  return { ...w, run: w.read, send, open, io, say, records, read, write, turnEnds, session };
}
const missing = (permission: string) => ({ error: `Unauthorized. Missing permission: ${permission}`, code: "unauthorized", param: "access_token", type: "authorization" });
const claims = (token: string) => JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString());

it("a session is made with its first run, and found again by its name", async () => {
  const c = await chat();
  const config = { tags: ["t"], idleTimeoutInSeconds: 30, basePayload: { chatId: "c1", message: { id: "m0" }, trigger: "submit-message", actionSource: "webhook", channelEvent: 1 } };
  const made = await c.open("c1", { tags: ["x"], metadata: { a: 1 } }, config);
  expect(made.status).toBe(201);
  const { id, runId, publicAccessToken, createdAt } = made.body;
  const kept = { tags: ["t"], idleTimeoutInSeconds: 30, basePayload: { chatId: "c1", message: { id: "m0" }, trigger: "submit-message" } };
  expect(made.body).toEqual({
    id: expect.stringMatching(/^session_[a-z0-9]+$/), externalId: "c1", type: "chat.agent", taskIdentifier: "chat", triggerConfig: kept, currentRunId: runId, tags: ["x"], metadata: { a: 1 },
    closedAt: null, closedReason: null, expiresAt: null, createdAt: expect.stringMatching(/Z$/), updatedAt: expect.stringMatching(/Z$/), runId: expect.stringMatching(/^run_/), publicAccessToken: expect.any(String), isCached: false, pendingVersion: false,
  });
  expect(claims(publicAccessToken)).toMatchObject({ pub: true, scopes: ["read:sessions:c1", "write:sessions:c1"], iss: "https://id.trigger.dev", aud: "https://api.trigger.dev" });
  expect(claims(publicAccessToken).exp - claims(publicAccessToken).iat).toBe(3600);
  const run = await c.run(runId);
  expect(run).toMatchObject({ taskIdentifier: "chat", tags: ["t"], payload: { chatId: "c1", message: { id: "m0" }, trigger: "submit-message", idleTimeoutInSeconds: 30, sessionId: id } });
  expect(run.payload.actionSource).toBeUndefined();

  // The same name is the same session, with the newer configuration.
  const again = await c.open("c1", { tags: ["other"] });
  expect({ status: again.status, body: again.body }).toMatchObject({ status: 200, body: { id, runId, isCached: true, tags: ["x"], triggerConfig: { basePayload: { chatId: "c1" } } } });
  const seen = await c.send("GET", "/api/v1/sessions/c1");
  expect(seen.body).toMatchObject({ id, currentRunId: runId, createdAt, triggerConfig: { basePayload: { chatId: "c1" } } });
  expect(Object.keys(seen.body)).not.toContain("runId");
  expect((await c.send("GET", `/api/v1/sessions/${id}`)).body).toEqual(seen.body);
  expect(await c.send("GET", "/api/v1/sessions/nope")).toMatchObject({ status: 404, body: { error: "Not found" } });
  // One with no name goes by its id.
  const nameless = (await c.open()).body;
  expect(nameless.externalId).toBeNull();
  expect(claims(nameless.publicAccessToken).scopes).toEqual([`read:sessions:${nameless.id}`, `write:sessions:${nameless.id}`]);
});

it("what cannot be a session is refused", async () => {
  const c = await chat();
  for (const body of [{}, { type: "a" }, { type: "a", taskIdentifier: "chat", triggerConfig: { basePayload: {} }, externalId: "session_x" }, { type: "a", taskIdentifier: "chat", triggerConfig: { basePayload: {}, maxAttempts: 11 } }]) expect((await c.send("POST", "/api/v1/sessions", body)).status).toBe(400);
  for (const name of ["a:out", "a:channels", "a:channels:b", "a/channels/b"]) {
    expect(await c.open(name)).toMatchObject({ status: 422, body: { error: 'externalId cannot contain ":channels:" or a "/channels" path segment, or end in ":channels", ":out" or ":in"' } });
  }
  expect(await c.open("m", { metadata: { mcpBinding: 1 } })).toMatchObject({ status: 422, body: { error: "metadata.mcpBinding is reserved for MCP agent chats and can't be set or changed" } });
  expect(await c.open("old", { expiresAt: "2020-01-01" })).toMatchObject({ status: 409, body: { error: "Session is expired; use a different externalId to create a new session" } });
  // A task nobody registered yet may come later.
  expect((await c.open("early", { taskIdentifier: "nope" })).status).toBe(201);
});

it("what is sent to a session is numbered, once, and only its own server says some things", async () => {
  const c = await chat();
  const { publicAccessToken: key } = (await c.open("c 1/x")).body;
  const io = c.io("c 1/x");
  expect(await c.send("POST", `${io}/in/append`, { kind: "message", payload: { chatId: "c", actionSource: "webhook", channelEvent: 1, x: 1 } }, { key, "x-part-id": "p1" })).toMatchObject({ status: 200, body: { ok: true, seq: 0 } });
  const twice = await c.send("POST", `${io}/in/append`, { kind: "message" }, { key, "x-part-id": "p1" });
  expect(twice).toMatchObject({ status: 200, body: { ok: true } });
  expect(twice.body.seq).toBeUndefined();
  expect((await c.send("POST", `${io}/in/append`, "plain", { key })).body).toEqual({ ok: true, seq: 1 });
  for (const kind of ["handover", "handover-skip"]) expect(await c.send("POST", `${io}/in/append`, { kind }, { key })).toMatchObject({ status: 403, body: { ok: false, error: "Appending a handover to the in channel requires secret key authentication" } });
  expect((await c.send("POST", `${io}/in/append`, { kind: "handover" })).body).toEqual({ ok: true, seq: 2 });
  expect(await c.send("POST", `${io}/out/append`, "x", { key })).toMatchObject({ status: 403, body: { ok: false, error: "Appending to the out channel requires secret key authentication" } });
  expect((await c.send("POST", `${io}/out/append`, "one")).body).toEqual({ ok: true, seq: 0 });
  expect(await c.send("POST", "/realtime/v1/sessions/nobody/in/append", "x")).toMatchObject({ status: 404, body: { error: "Resource not found" } });
  expect((await c.send("POST", `${io}/side/append`, "x")).status).toBe(400);

  const got = await c.records(`${io}/in`);
  expect(got.map(({ id, seqNum }) => [seqNum, id])).toEqual([[0, "p1"], [1, expect.any(String)], [2, expect.any(String)]]);
  expect(JSON.parse(got[0]!.data as string)).toEqual({ kind: "message", payload: { chatId: "c", x: 1 } });
  expect(got[1]!.data).toBe("plain");
  expect(got[0]!.timestamp).toBeWithin(Date.now() - 20_000, Date.now() + 1000);
  expect((await c.send("GET", `${io}/in/records?afterEventId=1`)).body.records.map((r: any) => r.seqNum)).toEqual([2]);
  expect((await c.send("GET", `${io}/in/records?afterEventId=99`)).body).toEqual({ records: [] });
  expect(await c.send("GET", `${io}/in/records?afterEventId=x`)).toMatchObject({ status: 400, body: { error: "Query Error" } });
  expect(await c.send("GET", `${io}/in/records`, undefined, { key })).toMatchObject({ status: 403, body: { ok: false, error: "Reading the in channel requires secret key authentication" } });
  expect((await c.send("GET", `${io}/out/records`, undefined, { key })).body.records).toHaveLength(1);
  // A name nobody used yet has an empty channel; an id that is not there has none.
  expect((await c.send("GET", "/realtime/v1/sessions/nobody/out/records")).body).toEqual({ records: [] });
  expect(await c.send("GET", "/realtime/v1/sessions/session_z/out/records")).toMatchObject({ status: 404, body: { error: "Not found" } });
});

it("a reader follows a channel from any record, or from the last", async () => {
  const c = await chat();
  const { id, publicAccessToken: key } = (await c.open("c1")).body;
  const out = `${c.io("c1")}/out`;
  for (const part of ["one", "two"]) await c.send("POST", `${out}/append`, part, { "x-part-id": part });
  const all = await c.read(out, { key });
  expect(all.headers.get("x-stream-version")).toBe("v2");
  expect(all.records).toEqual([
    { seq_num: 0, timestamp: expect.any(Number), body: '{"data":"one","id":"one"}' }, { seq_num: 1, timestamp: expect.any(Number), body: '{"data":"two","id":"two"}' }]);
  expect((await c.read(out, { "last-event-id": "0" })).records.map((r) => r.seq_num)).toEqual([1]);
  expect((await c.read(out, { "x-trigger-stream-start": "latest" })).records.map((r) => r.seq_num)).toEqual([1]);
  expect((await c.read("/realtime/v1/sessions/nobody/out")).records).toEqual([]);
  // One who reads by the other name is told of each record as it comes.
  const waiting = c.read(`${c.io(id)}/out`, { "last-event-id": "1", "timeout-seconds": "3" });
  await Bun.sleep(500);
  await c.send("POST", `${out}/append`, "three");
  expect((await waiting).records.map((r) => r.seq_num)).toEqual([2]);

  for (const [seconds, said] of [["0", "Timeout seconds must be greater than 0"], ["601", "Timeout seconds must be less than 600"], ["x", "Invalid timeout seconds"]]) expect(await c.send("GET", out, undefined, { "timeout-seconds": seconds! })).toMatchObject({ status: 400, text: said });
  expect(await c.send("GET", `${c.io("c1")}/in`, undefined, { key })).toMatchObject({ status: 403, text: "Reading the in channel requires secret key authentication" });
  expect((await c.send("GET", "/realtime/v1/sessions/session_z/out")).status).toBe(404);
  const head = await c.send("HEAD", out);
  expect([head.status, head.headers.get("x-last-chunk-index")]).toEqual([200, "0"]);
});

it("a task writes to its channel by itself: records that say something of the turn, and the end of old ones", async () => {
  const c = await chat();
  const { publicAccessToken: key } = (await c.open("c1")).body;
  const out = `${c.io("c1")}/out`;
  const opened = await c.send("PUT", out);
  expect({ status: opened.status, body: opened.body }).toEqual({ status: 202, body: { version: "v2" } });
  expect(await c.send("PUT", out, undefined, { key })).toMatchObject({ status: 403, text: "Initializing a session channel requires secret key authentication" });
  expect((await c.send("PUT", "/realtime/v1/sessions/nobody/out")).status).toBe(202);
  expect(await c.send("PUT", "/realtime/v1/sessions/session_z/out")).toMatchObject({ status: 404, body: { error: "Resource not found" } });

  expect(await c.write(out, [{ body: '{"data":{"type":"a","é":1},"id":"1"}' }, { body: '{"data":"b","id":"2"}' }])).toMatchObject({ start: { seq_num: 0 }, end: { seq_num: 2 }, tail: { seq_num: 2 } });
  expect((await c.read(out, { "x-peek-settled": "1" })).headers.get("x-session-settled")).toBeNull();
  await c.turnEnds("c1", 0);
  const turn = [["trigger-control", "turn-complete"], ["session-in-event-id", "0"]];
  expect(await c.records(out)).toEqual([
    { data: { type: "a", é: 1 }, id: "1", seqNum: 0, timestamp: expect.any(Number) }, { data: "b", id: "2", seqNum: 1, timestamp: expect.any(Number) },
    { data: "", id: "", seqNum: 2, timestamp: expect.any(Number), headers: turn as any }]);
  // With nothing more to come, who only looks is let go at once.
  const from = Date.now();
  const settled = await c.read(out, { key, "x-peek-settled": "1", "timeout-seconds": "20" });
  expect(Date.now() - from).toBeLessThan(5000);
  expect(settled.headers.get("x-session-settled")).toBe("true");
  expect(settled.records.at(-1)).toEqual({ seq_num: 2, timestamp: expect.any(Number), headers: turn as any });

  // `trim` deletes what comes before a record, and takes a number itself.
  const until2 = Buffer.alloc(8);
  until2.writeBigUInt64BE(2n);
  await c.write(out, [{ body: until2, headers: [["", "trim"]] }]);
  await until(() => c.records(out), (left) => left.length === 1);
  expect((await c.records(out))[0]!.seqNum).toBe(2);
  expect((await c.read(out)).records.map((r) => r.seq_num)).toEqual([2]);
  expect((await c.read(out, { "x-peek-settled": "1" })).headers.get("x-session-settled")).toBe("true");
  expect((await c.send("POST", `${out}/append`, "next")).body).toEqual({ ok: true, seq: 4 });
});

it("a run waits for what is sent to a session", async () => {
  const c = await chat();
  const { id, runId } = (await c.open("c1")).body;
  const wait = (body: object) => c.send("POST", `/api/v1/runs/${runId}/session-streams/wait`, body);
  const token = async (waitpoint: string) => (await c.send("GET", `/api/v1/waitpoints/tokens/${waitpoint}`)).body;
  await c.say("c1", 0);
  // One there already ends the wait at once.
  const first = await wait({ session: "c1", io: "in" });
  expect({ status: first.status, body: first.body }).toEqual({ status: 200, body: { waitpointId: expect.stringMatching(/^waitpoint_/), isCached: false } });
  expect(await token(first.body.waitpointId)).toMatchObject({ status: "COMPLETED", outputType: "application/json", output: '{"kind":"message","payload":{"chatId":"c1","n":0}}' });
  const [plain, whole] = [await wait({ session: id, io: "in", lastSeqNum: 0, timeout: "1m" }), await wait({ session: "c1", io: "in", lastSeqNum: 0, timeout: "1m", outputFormat: "record" })];
  expect((await token(plain.body.waitpointId)).status).toBe("WAITING");
  // The next one ends every wait.
  await c.begin(runId);
  expect((await c.send("POST", `/engine/v1/runs/${runId}/waitpoints/tokens/${whole.body.waitpointId}/wait`, {})).status).toBe(200);
  await c.send("POST", `${c.io("c1")}/in/append`, '{"kind":"stop"}', { "x-part-id": "pp" });
  for (const one of [plain, whole]) expect(await token(one.body.waitpointId)).toMatchObject({ status: "COMPLETED", outputType: "application/json", output: '{"kind":"stop"}' });
  // The run that asked for it is told which record it was.
  const { completedWaitpoints } = await until(() => c.latest(runId), (latest) => latest.completedWaitpoints.length > 0);
  expect(completedWaitpoints[0]).toMatchObject({ output: '{"seqNum":1,"id":"pp"}\n{"kind":"stop"}', outputType: "application/vnd.trigger.session-record" });

  expect(await wait({ session: "session_z", io: "in" })).toMatchObject({ status: 404, body: { error: "Session not found" } });
  expect(await c.send("POST", "/api/v1/runs/run_nope/session-streams/wait", { session: "c1", io: "in" })).toMatchObject({ status: 404, body: { error: "Run not found" } });
  expect((await wait({ session: "c1", io: "x" })).status).toBe(400);
  expect((await wait({ session: "nobody", io: "in" })).status).toBe(200);
});

it("a run hands its session over to a new one, once", async () => {
  const c = await chat();
  const { id, runId } = (await c.open("c1", {}, { tags: ["t"], basePayload: { chatId: "c1", message: "hi", messages: [], trigger: "submit-message", model: "m" } })).body;
  const go = (callingRunId: string, reason = "upgrade") => c.send("POST", "/api/v1/sessions/c1/end-and-continue", { callingRunId, reason });
  expect(await go("run_x")).toMatchObject({ status: 404, body: { error: "callingRunId not found in this environment" } });
  const next = await go(runId);
  expect({ status: next.status, body: next.body }).toEqual({ status: 200, body: { runId: expect.stringMatching(/^run_/), swapped: true, pendingVersion: false } });
  expect(next.body.runId).not.toBe(runId);
  // It goes on with the conversation: the first message is not given to it again.
  const run = await c.run(next.body.runId);
  expect({ tags: run.tags, payload: run.payload }).toEqual({ tags: ["t"], payload: { chatId: "c1", model: "m", sessionId: id, continuation: true, previousRunId: runId } });
  expect((await go(runId, "x")).body).toEqual({ runId: next.body.runId, swapped: false, pendingVersion: false });
  expect((await c.session("c1")).currentRunId).toBe(next.body.runId);
  await c.send("POST", "/api/v1/sessions/c1/close", {});
  expect(await go(next.body.runId)).toMatchObject({ status: 400, body: { error: "Cannot end-and-continue a closed session" } });
});

it("a session is changed, and closed once", async () => {
  const c = await chat();
  const { runId, publicAccessToken: key } = (await c.open("c1", { tags: ["x"], metadata: { a: 1 } })).body;
  const patch = (body: object, named = "c1", more = {}) => c.send("PATCH", `/api/v1/sessions/${named}`, body, more);
  expect(await patch({ tags: ["y"] })).toMatchObject({ status: 200, body: { tags: ["y"], metadata: { a: 1 }, currentRunId: runId } });
  expect((await patch({ metadata: null, externalId: "c1" })).body).toMatchObject({ tags: ["y"], metadata: null });
  expect(await patch({ externalId: "c2" })).toMatchObject({ status: 422, body: { error: "externalId cannot be changed after creation; close this session and create a new one with the desired externalId" } });
  expect(await patch({}, "nope")).toMatchObject({ status: 404, body: { error: "Session not found" } });
  expect((await patch({ tags: 1 })).status).toBe(400);
  expect((await patch({ externalId: " session_x" })).status).toBe(400);
  expect(await patch({ tags: [] }, "c1", { key })).toMatchObject({ status: 403, body: missing("admin:sessions") });

  const close = (body: object, named = "c1", more = {}) => c.send("POST", `/api/v1/sessions/${named}/close`, body, more);
  expect(await close({}, "nope")).toMatchObject({ status: 404, body: { error: "Session not found" } });
  expect(await close({}, "c1", { key })).toMatchObject({ status: 403, body: missing("admin:sessions") });
  const closed = await close({ reason: "bye" });
  expect(closed).toMatchObject({ status: 200, body: { closedReason: "bye", closedAt: expect.stringMatching(/Z$/), currentRunId: runId } });
  expect((await close({ reason: "again" })).body).toMatchObject({ closedReason: "bye", closedAt: closed.body.closedAt });
  // Its run is told, and nothing more is taken.
  const told = await c.records(`${c.io("c1")}/in`);
  expect(told.map((record) => JSON.parse(record.data as string))).toEqual([{ kind: "message", payload: { chatId: "c1", trigger: "close", closedReason: "bye" } }]);
  expect(await c.say("c1", 1)).toMatchObject({ status: 409, body: { ok: false, error: "Cannot append to a closed session", code: "session_closed", closedReason: "bye" } });
  expect(await c.send("PUT", `${c.io("c1")}/out`)).toMatchObject({ status: 400, text: "Cannot initialize a channel on a closed session" });
  expect(await c.open("c1")).toMatchObject({ status: 409, body: { error: "Session is closed; use a different externalId to create a new session" } });
  // A run that closes its own session needs no telling.
  const own = (await c.open("c2")).body;
  await close({ callingRunId: own.runId }, "c2");
  expect(await c.records(`${c.io("c2")}/in`)).toEqual([]);
});

it("a message sent to a session whose run ended starts another", async () => {
  const c = await chat();
  const { runId } = (await c.open("c1")).body;
  const { snapshot } = await c.begin(runId);
  await c.done(runId, snapshot);
  expect(await c.say("c1", 1)).toMatchObject({ status: 200, body: { ok: true, seq: 0 } });
  const now = await until(() => c.session("c1"), (session) => session.currentRunId !== runId);
  expect((await c.run(now.currentRunId)).payload).toMatchObject({ continuation: true, previousRunId: runId });
  // The next one finds that run.
  await c.say("c1", 2);
  expect((await c.session("c1")).currentRunId).toBe(now.currentRunId);
});

it("a run that ends with a message unread is followed by another", async () => {
  const c = await chat();
  const names = ["unread", "answered", "closing", "failed", "cancelled"];
  // All are made first: the official server holds a worker's call that finds nothing.
  const made: { name: string; runId: string }[] = [];
  for (const name of names) made.push({ name, runId: (await c.open(name)).body.runId });
  const [unread, answered, closing, failed, cancelled] = (await Promise.all(made.map(async (one) => ({ ...one, ...(await c.begin(one.runId)) })))) as [any, any, any, any, any];
  for (const { name } of [unread, answered, failed, cancelled]) await c.say(name, 1);
  await c.send("POST", `${c.io("closing")}/in/append`, { kind: "message", payload: { trigger: "preload" } });
  await c.turnEnds("answered", 0);
  await c.call("POST", `/api/v2/runs/${cancelled.runId}/cancel`);
  await c.end(failed.runId, failed.snapshot, { ok: false, error: { type: "STRING_ERROR", raw: "no" } });
  for (const { runId, snapshot } of [unread, answered, closing]) await c.done(runId, snapshot, 1);

  const next = await until(() => c.session("unread"), (session) => session.currentRunId !== unread.runId);
  expect((await c.run(next.currentRunId)).payload).toMatchObject({ chatId: "unread", continuation: true, previousRunId: unread.runId });
  await Bun.sleep(2000);
  for (const { name, runId } of [answered, closing, failed, cancelled]) expect({ name, run: (await c.session(name)).currentRunId }).toEqual({ name, run: runId });

  // The run after it answered that one, so it ends for good.
  const second = await c.begin(next.currentRunId);
  await c.turnEnds("unread", 0);
  await c.done(next.currentRunId, second.snapshot);
  await Bun.sleep(1500);
  expect((await c.session("unread")).currentRunId).toBe(next.currentRunId);
});

it("the sessions of an environment are listed, newest first, in pages", async () => {
  const c = await chat();
  await c.open("a1", { tags: ["x", "y"], metadata: { m: 1 } });
  await c.open("a2", { type: "other", taskIdentifier: "other" });
  const { publicAccessToken: key } = (await c.open("a3")).body;
  await c.send("POST", "/api/v1/sessions/a3/close", { reason: "r" });
  const list = async (query = "", more = {}) => (await c.send("GET", `/api/v1/sessions?${query}`, undefined, more)) as Reply;
  const names = async (query: string) => (await list(query)).body.data.map((session: any) => session.externalId);
  // The original's list follows its sessions a moment later.
  await until(() => list(), ({ body }) => body.data.length === 3 && body.data[0].closedAt);
  const all = (await list()).body;
  expect(all.pagination).toEqual({});
  const { triggerConfig, updatedAt, ...shown } = await c.session("a1");
  expect(all.data.map((session: any) => session.externalId)).toEqual(["a3", "a2", "a1"]);
  expect(all.data[2]).toMatchObject(shown);
  expect(all.data[2].triggerConfig).toBeUndefined();
  for (const [query, wanted] of [["filter[status]=CLOSED", ["a3"]], ["filter[status]=ACTIVE", ["a2", "a1"]], ["filter[status]=EXPIRED", []], ["filter[tags]=x", ["a1"]], ["filter[tags]=x,z", []], ["filter[type]=other", ["a2"]],
    ["filter[externalId]=a1", ["a1"]], ["filter[taskIdentifier]=other", ["a2"]], ["filter[taskIdentifier]=nope", []], ["filter[createdAt][period]=1h", ["a3", "a2", "a1"]], ["filter[createdAt][from]=1", ["a3", "a2", "a1"]], ["filter[createdAt][to]=1", []]] as const) {
    expect({ query, names: await names(query) }).toEqual({ query, names: wanted as any });
  }
  const first = (await list("page[size]=1")).body;
  expect([first.data[0].externalId, Object.keys(first.pagination)]).toEqual(["a3", ["next"]]);
  const second = (await list(`page[size]=1&page[after]=${first.pagination.next}`)).body;
  expect([second.data[0].externalId, Object.keys(second.pagination).toSorted()]).toEqual(["a2", ["next", "previous"]]);
  const back = (await list(`page[size]=1&page[before]=${second.pagination.previous}`)).body;
  expect([back.data[0].externalId, Object.keys(back.pagination)]).toEqual(["a3", ["next"]]);
  for (const query of ["filter[status]=NOPE", "filter[status]=CLOSED,ACTIVE", "page[after]=a&page[before]=b", "page[size]=0", "page[size]=101", "page[size]=x"]) expect({ query, status: (await list(query)).status }).toEqual({ query, status: 400 });
  expect(await list("", { key })).toMatchObject({ status: 403, body: missing("read:sessions or read:tasks") });
});

it("a public token opens only its own session", async () => {
  const c = await chat();
  const { id, publicAccessToken: key } = (await c.open("c1")).body;
  await c.open("c2");
  for (const named of ["c1", id]) expect((await c.send("GET", `/api/v1/sessions/${named}`, undefined, { key })).status).toBe(200);
  expect(await c.send("GET", "/api/v1/sessions/c2", undefined, { key })).toMatchObject({ status: 403, body: missing("read:sessions") });
  expect(await c.send("GET", `${c.io("c2")}/out/records`, undefined, { key })).toMatchObject({ status: 403, body: missing("read:sessions") });
  expect(await c.send("POST", `${c.io("c2")}/in/append`, "x", { key })).toMatchObject({ status: 403, body: missing("write:sessions") });
  expect(await c.send("POST", "/api/v1/sessions", { type: "a", externalId: "c1", taskIdentifier: "chat", triggerConfig: { basePayload: {} } }, { key })).toMatchObject({ status: 403, body: missing("trigger:tasks") });

  const token = async (...scopes: string[]) => (await c.send("POST", "/api/v1/auth/public-tokens", { scopes })).body.token as string;
  // What starts a chat holds the task and the session.
  const starts = (externalId: string, taskIdentifier: string, key: string) => c.send("POST", "/api/v1/sessions", { type: "a", externalId, taskIdentifier, triggerConfig: { basePayload: {} } }, { key });
  const both = await token("trigger:tasks:chat", "write:sessions:c9");
  expect((await starts("c9", "chat", both)).status).toBe(201);
  expect(await starts("c8", "chat", both)).toMatchObject({ status: 403, body: { error: "Unauthorized" } });
  expect(await starts("c1", "other", await token("trigger:tasks:other", "write:sessions:c1"))).toMatchObject({ status: 403, body: { error: "Unauthorized" } });
  // One side of it.
  const out = await token("read:sessions:c1:out");
  expect((await c.send("GET", `${c.io("c1")}/out/records`, undefined, { key: out })).status).toBe(200);
  expect((await c.send("GET", `${c.io("c1")}/in/records`, undefined, { key: out })).status).toBe(403);
});

it("a session has channels of other names, which start no run", async () => {
  const c = await chat();
  const { runId, publicAccessToken: key } = (await c.open("c1")).body;
  const { snapshot } = await c.begin(runId);
  await c.done(runId, snapshot);
  const tools = `${c.io("c1")}/channels/tools`;
  expect((await c.send("PUT", `${tools}/in`, undefined, { key })).status).toBe(202);
  expect(await c.send("PUT", `${tools}/out`, undefined, { key })).toMatchObject({ status: 403, text: "Initializing the out channel requires secret key authentication" });
  expect((await c.send("PUT", `${c.io("c1")}/channels/b%20d/out`)).status).toBe(400);
  expect((await c.send("POST", `${tools}/in/append`, "hello", { key, "x-part-id": "q" })).body).toEqual({ ok: true, seq: 0 });
  expect((await c.send("GET", `${tools}/in/records`, undefined, { key })).body.records).toMatchObject([{ data: "hello", id: "q", seqNum: 0 }]);
  expect((await c.read(`${tools}/in`, { key })).records.map((r) => r.seq_num)).toEqual([0]);
  expect(await c.send("POST", `${tools}/out/append`, "x", { key })).toMatchObject({ status: 403, body: { ok: false, error: "Appending to the out channel requires secret key authentication" } });
  expect((await c.write(`${tools}/out`, [{ body: '{"data":"x","id":"1"}' }])).start.seq_num).toBe(0);
  expect(await c.records(`${tools}/out`)).toMatchObject([{ data: "x", id: "1" }]);
  expect(await c.records(`${c.io("c1")}/in`)).toEqual([]);
  expect((await c.session("c1")).currentRunId).toBe(runId);
});
