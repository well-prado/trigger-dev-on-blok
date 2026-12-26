// Streams of a run: what a task writes little by little and others read while it does, and what others send to it.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createConnection, createServer } from "node:net";
import { auth, configure, runs, tasks } from "@trigger.dev/sdk";
import { startDev } from "./dev.ts";
import { approval, words, type asksTwice, type letsChildSpeak, type speaks } from "./example/src/tasks.ts";
import { TARGET, account } from "./target.ts";
import { startWorker, until } from "./worker.ts";

const it = (name: string, body: () => Promise<void>) => test.concurrent(name, body, 60_000);
let dev: Awaited<ReturnType<typeof startDev>> | undefined;
beforeAll(async () => {
  configure({ baseURL: TARGET.url, accessToken: account().devKey });
  dev = await startDev();
}, 70_000);
afterAll(async () => dev?.stop());

type Record = { seq_num: number; timestamp: number; body: string };
/** A worker with one run executing, and calls to the run's streams. */
async function executing() {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("a");
  const { snapshot } = await w.begin(id);
  const send = async (method: string, path: string, body?: string, headers: object = {}, key = w.key) => {
    const res = await fetch(new URL(`/realtime/v1/streams/${id}/${path}`, TARGET.url), { method, body, headers: { authorization: `Bearer ${key}`, ...headers } });
    return { status: res.status, headers: res.headers, text: method === "HEAD" ? "" : await res.text() };
  };
  /** The records a reader gets until `enough` came or the server ended the answer. */
  const read = async (path: string, enough: number, headers: object = {}, key = w.key) => {
    const cut = new AbortController();
    const res = await fetch(new URL(`/realtime/v1/streams/${id}/${path}`, TARGET.url), { headers: { authorization: `Bearer ${key}`, "timeout-seconds": "5", origin: "https://app.example.com", ...headers }, signal: cut.signal });
    expect(res.status).toBe(200);
    const records: Record[] = [];
    let text = "";
    for await (const chunk of res.body!.pipeThrough(new TextDecoderStream())) {
      text += chunk;
      const events = text.split("\n\n");
      text = events.pop()!;
      for (const event of events) if (event.includes("event: batch")) records.push(...JSON.parse(event.match(/^data: ?(.*)$/m)![1]!).records);
      if (records.length >= enough) break;
    }
    cut.abort();
    return { records, headers: res.headers };
  };
  return { ...w, id, snapshot, send, read };
}
const bodies = (records: Record[]) => records.map((record) => JSON.parse(record.body));

it("what is added to a stream is numbered, and read again from any number on", async () => {
  const run = await executing();
  const made = await run.send("PUT", "self/out");
  expect({ status: made.status, body: JSON.parse(made.text) }).toEqual({ status: 202, body: { version: expect.stringMatching(/^v[12]$/) } });
  expect(await run.send("POST", "self/out/append", "hello", { "x-part-id": "p1" })).toMatchObject({ status: 200, text: '{"ok":true}' });
  expect((await run.send("POST", "self/out/append", '{"a":1}')).status).toBe(200);
  const all = await run.read("out", 2);
  expect(all.records.map((r) => r.seq_num)).toEqual([0, 1]);
  expect(all.records[0]!.timestamp).toBeWithin(Date.now() - 20_000, Date.now() + 1000);
  expect(bodies(all.records)).toEqual([{ data: "hello", id: "p1" }, { data: '{"a":1}', id: expect.stringMatching(/./) }]);
  expect(all.headers.get("content-type")).toStartWith("text/event-stream");
  expect(all.headers.get("x-stream-version")).toBe("v2");
  // A browser reads it from another page.
  expect(all.headers.get("access-control-allow-origin")).toBeOneOf(["*", "https://app.example.com"]);
  expect((await run.read("out", 1, { "last-event-id": "0" })).records.map((r) => r.seq_num)).toEqual([1]);
  // The run says which streams it has.
  const shape = await fetch(new URL(`/realtime/v1/runs/${run.id}?offset=-1`, TARGET.url), { headers: { authorization: `Bearer ${run.key}` } });
  expect(((await shape.json()) as any)[0].value.realtimeStreams).toBe('{"out"}');
});

it("a reader who is there first gets each part as it is written", async () => {
  const run = await executing();
  await run.send("PUT", "self/out");
  const reading = run.read("out", 1).then((got) => ({ ...got, at: Date.now() }));
  await Bun.sleep(1500);
  const written = Date.now();
  await run.send("POST", "self/out/append", "now");
  const { records, at } = await reading;
  expect(bodies(records)[0].data).toBe("now");
  expect(at - written).toBeLessThan(700);
});

it("a reader is let go after the seconds it asked for without news", async () => {
  const run = await executing();
  const started = Date.now();
  expect((await run.read("out", 1, { "timeout-seconds": "2" })).records).toEqual([]);
  expect(Date.now() - started).toBeWithin(1500, 5000);
  for (const [seconds, text] of [["-3", "Timeout seconds must be greater than 0"], ["601", "Timeout seconds must be less than 600"]]) {
    for (const path of ["out", "input/out"]) expect(await run.send("GET", path, undefined, { "timeout-seconds": seconds })).toMatchObject({ status: 400, text });
  }
});

it("a stream is not written where there is no run, or one that ended", async () => {
  const run = await executing();
  expect(await run.send("PUT", "parent/out")).toMatchObject({ status: 404, text: "Target not found" });
  expect((await run.send("PUT", "other/out")).status).toBe(400);
  // The names of what others send are kept apart.
  expect((await run.send("PUT", "self/$trigger.input:x")).status).toBe(400);
  expect(await run.send("GET", "self/out")).toMatchObject({ status: 405, text: "Only HEAD requests are allowed for this endpoint" });
  expect((await run.send("HEAD", "self/out")).headers.get("x-last-chunk-index")).toBe("-1");
  expect((await run.send("PUT", "self/out", undefined, {}, (await executing()).key))).toMatchObject({ status: 404, text: "Run not found" });
  await run.send("POST", "self/out/append", "last");
  await run.done(run.id, run.snapshot);
  expect(await run.send("PUT", "self/out")).toMatchObject({ status: 400, text: "Cannot initialize a realtime stream on a completed run" });
  expect(await run.send("POST", "self/out/append", "x")).toMatchObject({ status: 400, text: "Cannot append to a realtime stream on a completed run" });
  const { status, text } = await run.send("POST", "input/msg", '{"data":1}');
  expect({ status, body: JSON.parse(text) }).toEqual({ status: 400, body: { ok: false, error: "Cannot send to input stream on a completed run" } });
  // What it wrote stays.
  expect(bodies((await run.read("out", 1)).records)[0].data).toBe("last");
});

it("what is sent to a run is read by it, or ends its wait", async () => {
  const run = await executing();
  const send = async (stream: string, body: string) => {
    const { status, text } = await run.send("POST", `input/${stream}`, body);
    return { status, body: JSON.parse(text) };
  };
  const wait = (body: object) => run.call("POST", `/api/v1/runs/${run.id}/input-streams/wait`, body);
  const token = async (id: string) => (await run.call("GET", `/api/v1/waitpoints/tokens/${id}`)).body;
  expect(await send("msg", '{"data":{"n":1}}')).toEqual({ status: 200, body: { ok: true } });
  expect(bodies((await run.read("input/msg", 1)).records)).toEqual([{ data: '{"n":1}', id: expect.stringMatching(/^inp_/) }]);
  // Sent before the wait, and not read yet.
  const before = await wait({ streamId: "msg" });
  expect(before).toEqual({ status: 200, body: { waitpointId: expect.stringMatching(/^waitpoint_/), isCached: false } });
  expect(await token(before.body.waitpointId)).toMatchObject({ status: "COMPLETED", output: '{"n":1}' });
  // Read already, so the wait is for the next.
  const next = await wait({ streamId: "msg", lastSeqNum: 0, idempotencyKey: "k", timeout: "1m", tags: "t" });
  expect(await token(next.body.waitpointId)).toMatchObject({ status: "WAITING", tags: ["t"] });
  expect((await wait({ streamId: "msg", lastSeqNum: 0, idempotencyKey: "k" })).body).toEqual({ waitpointId: next.body.waitpointId, isCached: true });
  await send("msg", '{"data":"two"}');
  expect(await token(next.body.waitpointId)).toMatchObject({ status: "COMPLETED", output: '"two"' });
  for (const bad of ["nope", "[]"]) expect(await send("msg", bad)).toEqual({ status: 400, body: { ok: false, error: "Invalid request body" } });
  expect(await send("$sandbox", '{"data":1}')).toMatchObject({ status: 422, body: { ok: false, code: "not_a_sandbox" } });
  expect((await wait({})).status).toBe(400);
});

/** A way to the server that breaks once, after the first records went through it. */
async function brittleWay() {
  const { hostname, port } = new URL(TARGET.url);
  let left = 1;
  let connections = 0;
  const server = createServer((client) => {
    connections += 1;
    const upstream = createConnection(Number(port), hostname);
    // Plain text, to see the records go by.
    client.on("data", (chunk) => upstream.write(chunk.toString("latin1").replace(/^accept-encoding:.*$/im, "accept-encoding: identity"), "latin1"));
    upstream.on("data", (chunk) => {
      client.write(chunk);
      if (left > 0 && chunk.includes("event: batch")) (left -= 1), setTimeout(() => (client.destroy(), upstream.destroy()), 50);
    });
    upstream.on("end", () => client.end());
    for (const socket of [client, upstream]) socket.on("error", () => (client.destroy(), upstream.destroy()));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${(server.address() as any).port}`, connections: () => connections, close: () => server.close() };
}

const SAID = ["The", "answer", "comes", "word", "by", "word", "."];

it("a browser reads what a task writes, and goes on after its connection breaks", async () => {
  const { id } = await tasks.trigger<typeof speaks>("speaks", { words: SAID, everyMs: 700 });
  const way = await brittleWay();
  const token = await auth.createPublicToken({ scopes: { read: { runs: [id] } } });
  const heard: { word: string; at: number }[] = [];
  await auth.withAuth({ baseURL: way.url, accessToken: token }, async () => {
    for await (const word of await words.read(id, { timeoutInSeconds: 20 })) {
      heard.push({ word, at: Date.now() });
      if (word === ".") break;
    }
  });
  expect(heard.map(({ word }) => word)).toEqual(SAID);
  expect(way.connections()).toBeGreaterThan(1);
  // Not all at the end.
  expect(heard.at(-1)!.at - heard[0]!.at).toBeGreaterThan(2500);
  way.close();
  expect((await runs.poll(id, { pollIntervalMs: 250 })).output).toEqual({ said: SAID.length });
});

it("whoever follows a run gets its streams with it", async () => {
  const { id } = await tasks.trigger<typeof speaks>("speaks", { words: SAID, everyMs: 100 });
  const heard: string[] = [];
  for await (const part of runs.subscribeToRun<typeof speaks>(id).withStreams<{ words: string }>()) {
    if (part.type === "words") heard.push(part.chunk);
    if (heard.length === SAID.length) break;
  }
  expect(heard).toEqual(SAID);
});

it("a child writes to its parent's stream", async () => {
  const { id } = await tasks.trigger<typeof letsChildSpeak>("lets-child-speak", { words: ["second", "third"], everyMs: 50 });
  await runs.poll(id, { pollIntervalMs: 250 });
  const heard: string[] = [];
  for await (const word of await words.read(id, { timeoutInSeconds: 5 })) if (heard.push(word) === 3) break;
  expect(heard).toEqual(["first", "second", "third"]);
});

it("a task hears what is sent to it, while it runs and while it waits", async () => {
  const { id } = await tasks.trigger<typeof asksTwice>("asks-twice", undefined);
  await approval.send(id, { by: "Ann" });
  await until(() => runs.retrieve(id), (run) => run.metadata?.["heard"] === "Ann", 30_000);
  await approval.send(id, { by: "Bob" });
  expect((await runs.poll(id, { pollIntervalMs: 250 })).output).toEqual({ heard: ["Ann"], first: "Ann", second: "Bob", late: false });
});
