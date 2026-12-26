// What a run did, as its trace tells it: the spans and logs its exporter sends, sent here by hand, and those the server adds.
import { expect, test } from "bun:test";
import { exporter, hex, post } from "./exporter.ts";
import { account } from "./target.ts";
import { call, must, startWorker, until } from "./worker.ts";

const it = (name: string, body: () => Promise<void>) => test.concurrent(name, body, 40_000);
const { url } = account();
/** The official keeps its traces in Postgres, or in ClickHouse as its cloud does: OFFICIAL_SPANS=clickhouse_v2, here as in official/up.sh.
 *  The second tells less, so ours follows the first (docs/adr/0002). What differs is what each test keeps behind this name. */
const columns = process.env.TARGET === "official" && process.env.OFFICIAL_SPANS === "clickhouse_v2";
/** The length of a span in a trace: ClickHouse's are ns, those of Postgres ms. */
const lasts = (ms: number) => columns ? ms * 1e6 : ms;
/** What the server says happened to a run, its error or its cancellation: a trace from ClickHouse has none of it. */
const told = (...events: object[]) => columns ? [] : events;
type Worker = Awaited<ReturnType<typeof startWorker>>;

const read = (w: Worker, id: string, what = "trace") => w.call("GET", `/api/v1/runs/${id}/${what}`);
/** The tree once it is as wanted: a server may store what it took a moment later. */
const tree = async (w: Worker, id: string, wanted: (root: any) => boolean) => (await until(() => read(w, id), ({ status, body }) => status === 200 && wanted(body.trace.rootSpan))).body.trace.rootSpan;
const outline = (span: any): any => [span.data.message, ...["isError", "isPartial", "isCancelled"].filter((name) => span.data[name]), ...span.children.map(outline)];

it("spans and logs make a tree under the run, without what the runner keeps to itself", async () => {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("a", {}, { n: 1 });
  expect(outline(await tree(w, id, () => true))).toEqual(["a", "isPartial"]);
  const out = await exporter(w, id);
  const [attempt, body] = [hex(8), hex(8)];
  await out.spans({ id: attempt, parent: out.root, name: "Attempt 1", kind: 5, attributes: { "$entity.type": "attempt", "$style.icon": "attempt" }, events: [{ name: "trigger.dev/start", after: 1, properties: { event: "fork", duration: 3 } }] });
  await out.spans({ id: body, parent: attempt, name: "run()", partial: true });
  await out.spans({ id: body, parent: attempt, name: "run()", ms: 7, attributes: { "order.id": 7, "order.items.[0]": "pen", "$usage.durationMs": 3 }, failed: true, events: [{ name: "exception", after: 1, properties: { "exception.type": "Error", "exception.message": "no pen", "exception.stacktrace": "Error: no pen\n    at run (src/tasks.ts:1:1)\n    at TaskExecutor.x (core:1:1)" } }] });
  await out.log(body, "looking", 9, { "payload.n": 1 });
  await out.log(body, "not found", 17);
  await w.done(id, out.snapshot);

  const root = await tree(w, id, (span) => !span.data.isPartial && span.children[0]?.children[0]?.children.length === 2);
  expect(outline(root)).toEqual(["a", ["Attempt 1", ["run()", "isError", ["looking"], ["not found", "isError"]]]]);
  expect(root).toMatchObject({ id: out.root, runId: id, data: { ...(!columns && { taskSlug: "a" }), level: "TRACE", events: [], duration: expect.any(Number) } });
  expect(root).not.toHaveProperty("parentId");
  const run = root.children[0].children[0];
  expect(root.children[0].data).not.toHaveProperty("properties");
  expect(run).toMatchObject({ id: body, parentId: attempt, runId: id, data: { duration: expect.closeTo(lasts(7), columns ? -3 : 2), ...(!columns && { properties: { "order.id": 7, "order.items.[0]": "pen" } }), events: [{ name: "exception", properties: { exception: { message: "no pen" } } }] } });
  expect(run.children.map(({ data }: any) => data.level)).toEqual(["INFO", "ERROR"]);

  const { events } = (await read(w, id, "events")).body;
  expect(events.map((event: any) => event.message).toSorted()).toEqual(["Attempt 1", "a", "looking", "not found", "run()"]);
  expect(events.find((event: any) => event.message === "Attempt 1")).toEqual({
    spanId: attempt, parentId: out.root, runId: id, message: "Attempt 1", style: { icon: "attempt" }, startTime: expect.stringMatching(/^\d{19}$/), duration: expect.closeTo(5_000_000, -4), isError: false, isPartial: false,
    isCancelled: false, kind: columns ? "UNSPECIFIED" : "CONSUMER", level: "TRACE", attemptNumber: 1,
    events: [{ name: "trigger.dev/start", time: expect.any(String), properties: { event: "fork", duration: 3 } }],
    ...(!columns && { idempotencyKey: null, environmentType: "DEVELOPMENT", taskSlug: "a" }),
  });
  expect((await read(w, id, `spans/${attempt}`)).body).toMatchObject({ ...(!columns && { entityType: "attempt" }), runId: id, parentId: out.root });
  const shown = (await read(w, id, `spans/${body}`)).body;
  expect(shown).toMatchObject({ message: "run()", isError: true, properties: { order: { id: 7, items: ["pen"] } }, events: [{ properties: { exception: { stacktrace: columns ? expect.stringContaining("(core:1:1)") : "at run (src/tasks.ts:1:1)" } } }] });
  expect(shown).not.toHaveProperty("triggeredRuns");
  expect(await read(w, id, `spans/${hex(8)}`)).toEqual({ status: 404, body: { error: "Span not found" } });
  expect((await read(w, "run_nope")).status).toBe(404);
});

it("a cancellation ends the spans still open", async () => {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("a");
  const out = await exporter(w, id);
  const [attempt, body] = [hex(8), hex(8)];
  await out.spans({ id: attempt, parent: out.root, name: "Attempt 1", partial: true }, { id: body, parent: attempt, name: "run()", partial: true });
  expect(outline(await tree(w, id, (span) => span.children.length === 1))).toEqual(["a", "isPartial", ["Attempt 1", "isPartial", ["run()", "isPartial"]]]);
  await must(w.call("POST", `/api/v2/runs/${id}/cancel`));
  expect(outline(await tree(w, id, () => true))).toEqual(["a", "isPartial", ["Attempt 1", "isPartial", ["run()", "isPartial"]]]);
  await must(w.end(id, (await w.latest(id)).snapshot.friendlyId, { ok: false, error: { type: "INTERNAL_ERROR", code: "TASK_RUN_CANCELLED" } }));
  const root = await tree(w, id, (span) => span.data.isCancelled);
  expect(outline(root)).toEqual(["a", "isCancelled", ["Attempt 1", "isCancelled", ["run()", "isCancelled"]]]);
  expect(root.data.events).toMatchObject(told({ name: "cancellation", properties: { reason: "Canceled by user" } }));
});

it("the wait before another attempt is in the trace, and a failed run ends with its error", async () => {
  const w = await startWorker([{ id: "a", retry: { maxAttempts: 2 } }]);
  const id = await w.trigger("a");
  const { snapshot } = await w.begin(id);
  const error = { type: "BUILT_IN_ERROR", name: "RangeError", message: "boom", stackTrace: "RangeError: boom" };
  const failed = { ok: false, error, retry: { timestamp: Date.now() + 900, delay: 900 } };
  await w.end(id, snapshot, failed);
  const delay = (await tree(w, id, (span) => span.children.length === 1)).children[0].data;
  expect(delay).toMatchObject({ message: "Retry #1 delay", ...(!columns && { properties: { retryAt: new Date(failed.retry.timestamp).toISOString() } }), isPartial: false });
  expect(delay.duration).toBeWithin(1, lasts(901));
  const { body } = await w.start(id, (await w.latest(id)).snapshot.friendlyId);
  await w.end(id, body.snapshot.friendlyId, failed);
  expect((await tree(w, id, (span) => !span.data.isPartial)).data).toMatchObject({ isError: true, events: told({ name: "exception", properties: { exception: { type: "RangeError", message: "boom" } } }) });
});

it("memory running out ends the spans the process left open", async () => {
  const w = await startWorker([{ id: "a", retry: { maxAttempts: 2, outOfMemory: { machine: "large-1x" } } }]);
  const id = await w.trigger("a");
  const out = await exporter(w, id);
  await out.spans({ id: hex(8), parent: out.root, name: "Attempt 1", partial: true });
  await w.end(id, out.snapshot, { ok: false, error: { type: "INTERNAL_ERROR", code: "TASK_PROCESS_OOM_KILLED", message: "out" } });
  if (columns) {
    // There the span stays open until the run ends.
    await Bun.sleep(3000);
    return expect(outline(await tree(w, id, (span) => span.children.length > 0))).toEqual(["a", "isPartial", ["Attempt 1", "isPartial"], ["Retry #1 delay after OOM"]]);
  }
  const root = await tree(w, id, (span) => span.children.some((one: any) => one.data.isError));
  const attempt = root.children.find((one: any) => one.data.message === "Attempt 1").data;
  expect(attempt).toMatchObject({ isError: true, isPartial: false, events: [{ name: "exception", properties: { exception: { type: "Internal error", message: "TASK_PROCESS_OOM_KILLED: out" } } }] });
  expect(root.data.isPartial).toBe(true);
});

/** Triggers as the code of a run does. */
async function fromRun(w: Worker, traceparent: string, options: object, headers: Record<string, string> = {}) {
  const res = await fetch(new URL("/api/v1/tasks/b/trigger", url), {
    method: "POST", headers: { authorization: `Bearer ${w.key}`, "content-type": "application/json", "x-trigger-worker": "true", traceparent, ...headers }, body: JSON.stringify({ payload: {}, options }),
  });
  return (await must(Promise.resolve({ status: res.status, body: await res.json() }))).id as string;
}

it("a run waited for is in the trace of its parent, and one that is not has its own", async () => {
  const w = await startWorker([{ id: "a" }, { id: "b" }]);
  const parent = await w.trigger("a");
  const out = await exporter(w, parent);
  const [waits, forgets] = [hex(8), hex(8)];
  await out.spans({ id: waits, parent: out.root, name: "triggerAndWait()", kind: 4 }, { id: forgets, parent: out.root, name: "trigger()", kind: 4 });
  const child = await fromRun(w, out.traceparent(waits), { parentRunId: parent, resumeParentOnCompletion: true });
  const alone = await fromRun(w, out.traceparent(forgets), { parentRunId: parent }, { "x-trigger-span-parent-as-link": "1" });
  const root = await tree(w, parent, (span) => span.children.length === 2 && span.children.some((one: any) => one.children.length));
  expect(outline(root).slice(2).toSorted()).toEqual([["trigger()"], ["triggerAndWait()", ["b", "isPartial"]]]);
  expect((await read(w, child)).body.trace).toMatchObject({ traceId: out.trace, rootSpan: { runId: child, parentId: waits } });
  const other = (await until(() => read(w, alone), ({ status }) => status === 200)).body.trace;
  expect(other.traceId).not.toBe(out.trace);
  expect(other.rootSpan.runId).toBe(alone);
  for (const [span, run] of [[waits, child], [forgets, alone]]) {
    expect((await read(w, parent, `spans/${span}`)).body.triggeredRuns).toEqual([{ runId: run, taskIdentifier: "b", status: "PENDING", createdAt: expect.any(String) }]);
  }
  const { token } = await must(call("POST", "/api/v1/auth/public-tokens", w.key, { scopes: [`read:runs:${parent}`] }));
  const seen = await call("GET", `/api/v1/runs/${parent}/spans/${waits}`, token);
  expect(seen.status).toBe(200);
  expect(seen.body).not.toHaveProperty("triggeredRuns");
  expect((await call("GET", `/api/v1/runs/${alone}/trace`, token)).status).toBe(403);
  // The trace of the parent holds the child; a child never opens what is only its parent's.
  expect((await read(w, child, `spans/${out.root}`)).status).toBe(404);

  for (const query of ["page[size]=x", "page[size]=0", "page[after]=x"]) expect((await read(w, parent, `trace?${query}`)).status).toBe(400);
  expect((await read(w, child, "trace?page[size]=5")).status).toBe(400);
});

it("waiting for a run that was already there shows in the trace of who waits", async () => {
  const w = await startWorker([{ id: "a" }, { id: "b" }]);
  const first = await w.trigger("b", { idempotencyKey: "once" });
  const parent = await w.trigger("a");
  const out = await exporter(w, parent);
  const waits = hex(8);
  await out.spans({ id: waits, parent: out.root, name: "triggerAndWait()", kind: 4 });
  expect(await fromRun(w, out.traceparent(waits), { parentRunId: parent, resumeParentOnCompletion: true, idempotencyKey: "once" })).toBe(first);
  const at = (span: any) => span.children[0]?.children[0];
  const open = at(await tree(w, parent, (span) => !!at(span)?.children.length));
  expect(outline(open)).toEqual(["b (cached)", "isPartial", ["There's an existing run for idempotencyKey: once"]]);
  expect(open.runId).toBe(first);
  const { snapshot } = await w.begin(first);
  await w.done(first, snapshot);
  const ended = at(await tree(w, parent, (span) => !at(span).data.isPartial));
  expect(outline(ended)).toEqual(["b", ["There's an existing run for idempotencyKey: once"]]);
  expect(ended.runId).toBe(columns ? first : parent);
});

it("a traceparent from outside does not choose the trace", async () => {
  const w = await startWorker([{ id: "b" }]);
  const trace = hex(16);
  const id = await fromRun(w, `00-${trace}-${hex(8)}-01`, {}, { "x-trigger-worker": "" });
  const { body } = await until(() => read(w, id), ({ status }) => status === 200);
  expect(body.trace.traceId).not.toBe(trace);
});

it("metrics are taken, and what is not OTLP is refused", async () => {
  expect((await post("metrics", { resourceMetrics: [] })).status).toBe(200);
  expect((await fetch(new URL("/otel/v1/traces", url), { method: "POST", headers: { "content-type": "text/plain" }, body: "x" })).status).toBe(400);
});

// What a model was asked and what it cost, as the AI SDK tells it in the attributes of its spans.
const CALLS: Record<string, { name: string; attributes: object }> = {
  "a whole call": { name: "ai.generateText", attributes: {
    "ai.operationId": "ai.generateText", "ai.model.id": "gpt-4o", "ai.model.provider": "openai.responses", "ai.usage.inputTokens": 1200, "ai.usage.outputTokens": 30, "ai.response.text": "Hi.", "ai.response.finishReason": "stop",
    "ai.prompt": JSON.stringify({ system: "Be brief.", prompt: "Say hi" }), "ai.telemetry.metadata.userId": "u1", "ai.telemetry.metadata.prompt.slug": "greeting", "ai.telemetry.metadata.prompt.version": "1",
  } },
  "one answer, some of it from the cache": { name: "ai.generateText.doGenerate", attributes: {
    "ai.operationId": "ai.generateText.doGenerate", "gen_ai.system": "openai.responses", "gen_ai.request.model": "gpt-4o", "gen_ai.response.model": "gpt-4o-2024-08-06", "gen_ai.usage.input_tokens": 1200, "gen_ai.usage.output_tokens": 30,
    "gen_ai.usage.cache_read_input_tokens": 1000, "ai.response.finishReason": "stop", "ai.response.text": "Hi.", "ai.prompt.messages": JSON.stringify([{ role: "system", content: "Be brief." }, { role: "user", content: [{ type: "text", text: "Say hi" }] }]),
    "ai.telemetry.metadata.userId": "u1", "ai.telemetry.metadata.prompt.slug": "greeting", "ai.telemetry.metadata.prompt.version": "1",
  } },
  "a streamed answer": { name: "ai.streamText.doStream", attributes: {
    "ai.operationId": "ai.streamText.doStream", "gen_ai.system": "anthropic.messages", "gen_ai.request.model": "claude-sonnet-4-5", "gen_ai.response.model": "claude-sonnet-4-5-20250929", "gen_ai.usage.input_tokens": 250_000, "gen_ai.usage.output_tokens": 2000,
    "ai.response.msToFirstChunk": 420, "ai.response.avgOutputTokensPerSecond": 55, "ai.response.finishReason": "tool-calls", "ai.response.toolCalls": JSON.stringify([{ toolCallId: "c1", toolName: "weather", input: { city: "Oslo" } }]),
  } },
  "a price the gateway tells": { name: "ai.generateText.doGenerate", attributes: {
    "ai.operationId": "ai.generateText.doGenerate", "gen_ai.system": "gateway", "gen_ai.request.model": "xai/grok-x", "gen_ai.response.model": "xai/grok-x", "gen_ai.usage.input_tokens": 10, "gen_ai.usage.output_tokens": 5,
    "ai.response.providerMetadata": JSON.stringify({ gateway: { routing: { finalProvider: "xai" }, cost: "0.0006615" } }),
  } },
  "a model nobody knows": { name: "chat {gen_ai.request.model}", attributes: { "gen_ai.operation.name": "chat", "gen_ai.request.model": "house-1", "gen_ai.usage.input_tokens": 10, "gen_ai.usage.output_tokens": 5 } },
  "an agent, which repeats what its calls cost": { name: "invoke_agent helper", attributes: { "gen_ai.operation.name": "invoke_agent", "gen_ai.provider.name": "openai", "gen_ai.request.model": "gpt-4o", "gen_ai.usage.input_tokens": 100, "gen_ai.usage.output_tokens": 50 } },
  "a tool": { name: "ai.toolCall", attributes: { "ai.operationId": "ai.toolCall", "ai.toolCall.name": "weather", "ai.toolCall.id": "c1", "ai.toolCall.args": "{\"city\":\"Oslo\"}" } },
  "a prompt": { name: "prompt.resolve()", attributes: { "prompt.slug": "greeting", "prompt.version": 1, "$style.icon": "file-text" } },
};

// Alone, as snapshots are not for tests that run together.
test("a call to a model is shown with what it cost, and counts once", async () => {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("a", {}, { options: { tags: ["user:u9", "plain"] } });
  const out = await exporter(w, id);
  const ids = Object.fromEntries(Object.keys(CALLS).map((what) => [what, hex(8)]));
  await out.spans({ id: ids["a streamed answer"]!, parent: out.root, partial: true, ...CALLS["a streamed answer"]! });
  await out.spans(...Object.entries(CALLS).map(([what, call]) => ({ id: ids[what]!, parent: out.root, ms: 2000, ...call })));
  await tree(w, id, (span) => span.children.length === Object.keys(CALLS).length && span.children.every((one: any) => !one.data.isPartial));

  const { events } = (await read(w, id, "events")).body;
  // The ids of a model and its prices are each server's own.
  const same = (value: unknown) => JSON.parse(JSON.stringify(value, (key, inside) => (/_id$/.test(key) && typeof inside === "string" ? "id" : inside)));
  for (const [what, spanId] of Object.entries(ids)) {
    const { style, message } = events.find((event: any) => event.spanId === spanId);
    const { properties, ai } = (await read(w, id, `spans/${spanId}`)).body;
    if (ai) ai.durationMs = "as the span says";
    expect(same({ message, style, llm: properties.trigger?.llm, ai })).toMatchSnapshot(what);
  }
  const asked = "SELECT operation_id, task_identifier, gen_ai_system, request_model, response_model, finish_reason, cost_source, input_tokens, output_tokens, total_tokens, input_cost, output_cost, total_cost, provider_cost, cached_read_tokens, cached_read_cost, cache_creation_tokens, cache_creation_cost, ms_to_first_chunk, tokens_per_second, metadata, prompt_slug, prompt_version, duration FROM llm_metrics ORDER BY operation_id, response_model";
  const { body } = await until(() => w.call("POST", "/api/v1/query", { query: asked, scope: "environment", period: "1h" }), ({ body }) => body.results?.length >= 3);
  expect(body.results).toMatchSnapshot("counted");
}, 40_000);
