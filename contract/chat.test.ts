// The AI chat of the official docs' quick start, run by the official CLI and shown by its own page: chat/ holds the three files
// of the docs as they are, and model.ts plays the language model.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { startDev } from "./dev.ts";
import { startModel } from "./model.ts";
import { TARGET, account } from "./target.ts";
import { call, must, until } from "./worker.ts";

const a = account();
const model = startModel();
let dev: Awaited<ReturnType<typeof startDev>>;
beforeAll(async () => {
  dev = await startDev("chat", { ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: "none" });
}, 90_000);
afterAll(async () => {
  await dev?.stop();
  model.stop();
});

function openPage(chat: string) {
  const page = Bun.spawn(["bun", "page.tsx", chat], { cwd: join(import.meta.dir, "chat"), stdin: "pipe", stdout: "pipe", stderr: "pipe", env: { ...process.env, TRIGGER_API_URL: TARGET.url, TRIGGER_SECRET_KEY: a.devKey } });
  const shown: string[] = [];
  let wrong = "";
  void (async () => {
    for await (const chunk of page.stdout) shown.push(...new TextDecoder().decode(chunk).split("\n").filter(Boolean));
  })();
  void (async () => {
    for await (const chunk of page.stderr) wrong += new TextDecoder().decode(chunk);
  })();
  return {
    shown,
    say: (line: string) => (page.stdin.write(`${line}\n`), page.stdin.flush()),
    /** Waits for a text at the end of the page, or for the slow reply to have begun. */
    shows: async (text: string, withinMs = 30_000) => {
      await until(async () => `${shown.at(-1) ?? ""}`, (last) => last.endsWith(text) || (text === "…" && last.includes(" w5 ")), withinMs).catch((error) => {
        throw new Error(`${error.message}\n${wrong}\n${dev.log().slice(-3000)}`);
      });
    },
    close: async () => (page.kill(), await page.exited),
  };
}
const session = async (chat: string) => must(call("GET", `/api/v1/sessions/${chat}`, a.devKey));
const run = async (id: string) => must(call("GET", `/api/v3/runs/${id}`, a.devKey));

test("a chat answers word by word, and remembers", async () => {
  const chat = crypto.randomUUID();
  const page = openPage(chat);
  page.say("send one");
  await page.shows("user: one assistant: you said one.");
  // It came in parts, not all at once.
  expect(page.shown.length).toBeGreaterThan(1);
  page.say("send two");
  await page.shows("user: two assistant: you said one, two.");
  const { currentRunId } = await session(chat);
  expect(await run(currentRunId)).toMatchObject({ taskIdentifier: "my-chat", tags: expect.arrayContaining([`chat:${chat}`]) });

  // One who opens it again goes on with the same run.
  await page.close();
  const again = openPage(chat);
  again.say("send three");
  await again.shows("user: three assistant: you said one, two, three.");
  expect((await session(chat)).currentRunId).toBe(currentRunId);
  await again.close();
}, 120_000);

test("a reply is stopped, and the chat goes on", async () => {
  const page = openPage(crypto.randomUUID());
  page.say("send slow one");
  await page.shows("…");
  page.say("stop");
  await Bun.sleep(1500);
  const cut = page.shown.length;
  await Bun.sleep(1000);
  expect(page.shown.length).toBe(cut);
  page.say("send two");
  await page.shows("user: two assistant: you said slow one, two.");
  await page.close();
}, 120_000);

test("a chat whose run is gone goes on in another, which remembers", async () => {
  const chat = crypto.randomUUID();
  const page = openPage(chat);
  page.say("send one");
  await page.shows("you said one.");
  const { currentRunId } = await session(chat);
  await must(call("POST", `/api/v2/runs/${currentRunId}/cancel`, a.devKey));
  await until(() => run(currentRunId), ({ status }) => status === "CANCELED", 30_000);
  page.say("send two");
  await page.shows("user: two assistant: you said one, two.", 40_000);
  expect((await session(chat)).currentRunId).not.toBe(currentRunId);
  await page.close();
}, 120_000);
