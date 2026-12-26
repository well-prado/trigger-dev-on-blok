// The tasks of the contract project. They run unchanged on the official server and on ours.
import { readFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { hostname, networkInterfaces } from "node:os";
import { idempotencyKeys, logger, metadata, prompts, queue, schedules, streams, task, wait } from "@trigger.dev/sdk";
import { buffer } from "@trigger.dev/sdk/preview";

export const echo = task({
  id: "echo",
  run: async (payload: unknown) => {
    logger.info("echo", { payload: payload as Record<string, unknown> });
    return { echoed: payload };
  },
});

/** Runs once for the items of a window, each as it was sent. */
export const inWindows = buffer.task({
  id: "in-windows",
  buffer: { maxItems: 3, maxDelay: "2s" },
  run: async (items: { at: Date; n: number }[]) => ({ all: items.map(({ n }) => n), dates: items.every(({ at }) => at instanceof Date) }),
});

export const fillsWindows = task({
  id: "fills-windows",
  run: async (_: unknown, { ctx }) => {
    const options = { bufferKey: ctx.run.id, tags: [ctx.run.id] };
    await inWindows.trigger({ at: new Date(), n: 1 }, options);
    await inWindows.batchTrigger([2, 3, 4].map((n) => ({ payload: { at: new Date(), n }, options })));
  },
});

export const failsTwice = task({
  id: "fails-twice",
  run: async (_: unknown, { ctx }) => {
    if (ctx.attempt.number < 3) throw new Error(`attempt ${ctx.attempt.number} fails`);
    return { attempts: ctx.attempt.number };
  },
});

export const alwaysFails = task({
  id: "always-fails",
  retry: { maxAttempts: 1 },
  run: async () => {
    throw new TypeError("it never works");
  },
});

export const parent = task({
  id: "parent",
  run: async (payload: { value: number }) => {
    const child = await echo.triggerAndWait({ value: payload.value });
    if (!child.ok) throw child.error;
    const failed = await alwaysFails.triggerAndWait();
    return { child: child.output, failedOk: failed.ok };
  },
});

export const fanOut = task({
  id: "fan-out",
  run: async (payload: { count: number }) => {
    const { runs } = await echo.batchTriggerAndWait(Array.from({ length: payload.count }, (_, i) => ({ payload: { i } })));
    return { outputs: runs.map((r) => (r.ok ? r.output : null)) };
  },
});

export const sleeps = task({
  id: "sleeps",
  run: async (payload: { seconds: number; tells?: boolean }) => {
    if (payload.tells) {
      metadata.set("machine", hostname());
      await metadata.flush();
    }
    const before = Date.now();
    await wait.for({ seconds: payload.seconds });
    return { waitedMs: Date.now() - before };
  },
});

export const where = task({ id: "where", run: async () => ({ machine: hostname(), startedAt: Date.now() }) });

export const waitsForToken = task({
  id: "waits-for-token",
  run: async (payload: { tokenId: string }) => {
    const answer = await wait.forToken<{ approved: boolean }>(payload.tokenId);
    return answer.ok ? { approved: answer.output.approved } : { timedOut: true };
  },
});

export const reportsProgress = task({
  id: "reports-progress",
  run: async () => {
    metadata.set("step", 1);
    metadata.increment("count", 2);
    await metadata.flush();
    return { done: true };
  },
});

export const oncePerKey = task({
  id: "once-per-key",
  run: async () => {
    const key = await idempotencyKeys.create("child");
    const a = await echo.trigger({ n: 1 }, { idempotencyKey: key });
    const b = await echo.trigger({ n: 2 }, { idempotencyKey: key });
    return { sameRun: a.id === b.id };
  },
});

const oneAtATime = queue({ name: "one-at-a-time", concurrencyLimit: 1 });

/** Says when it ran, so a test can see that no two runs of the queue overlapped. */
export const exclusive = task({
  id: "exclusive",
  queue: oneAtATime,
  run: async (payload: { ms: number }) => {
    const start = Date.now();
    await new Promise((done) => setTimeout(done, payload.ms));
    return { start, end: Date.now() };
  },
});

export const slow = task({
  id: "slow",
  run: async (_: unknown, { signal }) => {
    await new Promise((done) => {
      const timer = setTimeout(done, 50_000);
      signal.addEventListener("abort", () => (clearTimeout(timer), done(null)));
    });
    return { finished: true };
  },
});

export const onSchedule = schedules.task({
  id: "on-schedule",
  run: async (payload) => ({ timezone: payload.timezone, externalId: payload.externalId ?? null }),
});

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

export const words = streams.define<string>({ id: "words" });
export const approval = streams.input<{ by: string }>({ id: "approval" });

/** Writes one word at a time, as a model answers. */
export const speaks = task({
  id: "speaks",
  run: async (payload: { words: string[]; everyMs: number; to?: "parent" }) => {
    async function* answer() {
      for (const word of payload.words) {
        yield word;
        await pause(payload.everyMs);
      }
    }
    const { waitUntilComplete } = words.pipe(answer(), { target: payload.to ?? "self" });
    await waitUntilComplete();
    return { said: payload.words.length };
  },
});

export const letsChildSpeak = task({
  id: "lets-child-speak",
  run: async (payload: { words: string[]; everyMs: number }) => {
    await words.append("first");
    await speaks.triggerAndWait({ ...payload, to: "parent" }).unwrap();
    return { done: true };
  },
});

/** Hears what is sent to it: the first while it runs, the second as a wait. */
export const asksTwice = task({
  id: "asks-twice",
  run: async () => {
    const heard: string[] = [];
    const { off } = approval.on(({ by }) => void heard.push(by));
    const first = await approval.once({ timeoutMs: 30_000 }).unwrap();
    off();
    metadata.set("heard", first.by);
    await metadata.flush();
    const second = await approval.wait({ timeout: "1m" }).unwrap();
    const late = await approval.wait({ timeout: "2s" });
    return { heard, first: first.by, second: second.by, late: late.ok };
  },
});

const connects = (address: string) =>
  new Promise<boolean>((give) => {
    const at = address.lastIndexOf(":");
    const socket = connect({ host: address.slice(0, at), port: Number(address.slice(at + 1)), timeout: 2_000 });
    const end = (open: boolean) => (socket.destroy(), give(open));
    socket.on("connect", () => end(true)).on("timeout", () => end(false)).on("error", () => end(false));
  });

/** What code inside a sandbox can see and reach. It may listen for a while, for another run to look for it. */
export const looksAround = task({
  id: "looks-around",
  run: async ({ addresses = [], urls = [], listenMs = 0 }: { addresses?: string[]; urls?: string[]; listenMs?: number }) => {
    const own = Object.values(networkInterfaces()).flat().filter((one) => one && !one.internal).map((one) => one!.address);
    if (listenMs) {
      const server = createServer((socket) => socket.end()).listen(4444, "0.0.0.0");
      metadata.set("own", own);
      await metadata.flush();
      await new Promise((wake) => setTimeout(wake, listenMs));
      server.close();
    }
    const open = (await Promise.all(addresses.map(async (one) => ((await connects(one)) ? one : null)))).filter((one) => one !== null);
    const read = await Promise.all(urls.map((url) => fetch(url, { signal: AbortSignal.timeout(3_000) }).then((res) => res.text(), () => null)));
    return { own, open, read, variables: Object.keys(process.env), kernel: readFileSync("/proc/version", "utf8") };
  },
});

const greeting = prompts.define({
  id: "greeting",
  description: "Says hello to a customer",
  model: "gpt-4o",
  config: { temperature: 0.4 },
  content: "Say hello to {{name}} in one sentence.",
});

type Call = { system: string; model: string; input: number; output: number; cached?: number };

/** Tells of calls to models as the AI SDK does, and calls none. */
export const asksModel = task({
  id: "asks-model",
  run: async ({ calls, name = "Ana" }: { calls: Call[]; name?: string }) => {
    const prompt = await greeting.resolve({ name });
    const { experimental_telemetry: said } = prompt.toAISDKTelemetry();
    const about = Object.fromEntries(Object.entries(said.metadata ?? {}).map(([key, value]) => [`ai.telemetry.metadata.${key}`, value]));
    for (const { system, model, input, output, cached = 0 } of calls) {
      await logger.trace("ai.streamText.doStream", () => pause(200), {
        attributes: {
          ...about,
          "ai.operationId": "ai.streamText.doStream", "gen_ai.system": system, "gen_ai.request.model": model, "gen_ai.response.model": model, "gen_ai.usage.input_tokens": input, "gen_ai.usage.output_tokens": output,
          "gen_ai.usage.cache_read_input_tokens": cached, "ai.response.msToFirstChunk": 80 + output, "ai.response.avgOutputTokensPerSecond": output * 5, "ai.response.finishReason": "stop", "ai.response.text": `Hello, ${name}!`,
          "ai.prompt.messages": JSON.stringify([{ role: "system", content: "Be brief." }, { role: "user", content: [{ type: "text", text: prompt.text }] }]),
        },
      });
    }
    return { version: prompt.version, text: prompt.text };
  },
});
