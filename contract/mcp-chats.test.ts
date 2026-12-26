// The tools of the MCP server that talk with an agent of the project, which the official CLI's `dev` runs (chat/), and the one
// that says what is wrong with the server.
//   TARGET=blok bun account.ts && CHROMIUM=... TARGET=blok bun test mcp-chats.test.ts
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { agent, approveAndDo, ask, closeAgents, refusedTo } from "./agent.ts";
import { startDev } from "./dev.ts";
import { startModel } from "./model.ts";
import { closeBrowser, owner as signedIn } from "./page.ts";
import type { Browser } from "./person.ts";
import { account } from "./target.ts";
import { call, must, until } from "./worker.ts";

const a = account();
const model = startModel();
let dev: Awaited<ReturnType<typeof startDev>>;
let mine: Client;
let me: Browser;
const inDev = (args: object = {}) => ({ projectRef: a.projectRef, environment: "dev", ...args });
const session = (chat: string) => must(call("GET", `/api/v1/sessions/${chat}`, a.devKey));
const start = (chatId: string, more: object = {}) => approveAndDo(mine, me, "start_agent_chat", inDev({ agentId: "my-chat", chatId, ...more }));
/** Sends a message and waits for the whole answer. */
async function say(chatId: string, message: string) {
  const { text, isError } = await ask(mine, "send_agent_message", { chatId, message });
  expect({ text, isError }).toMatchObject({ isError: false });
  return text;
}

beforeAll(async () => {
  [dev, mine, me] = await Promise.all([startDev("chat", { ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: "none" }), agent(a.pat), signedIn()]);
}, 90_000);
afterAll(async () => {
  await Promise.all([dev?.stop(), closeAgents(), closeBrowser()]);
  model.stop();
});

test("an agent talks with an agent, which remembers, and says when it is done", async () => {
  const chat = crypto.randomUUID();
  await refusedTo(mine, "send_agent_message", { chatId: chat, message: "one" }, /No active chat with chatId|No active chat/);
  const started = await start(chat, { clientData: { plan: "free" } });
  expect(started).toContain(chat);
  const { currentRunId, id } = await session(chat);
  expect(started).toContain(id);
  expect(await must(call("GET", `/api/v3/runs/${currentRunId}`, a.devKey))).toMatchObject({ taskIdentifier: "my-chat", tags: expect.arrayContaining([`chat:${chat}`]) });

  expect(await say(chat, "one")).toContain("you said one.");
  expect(await say(chat, "two")).toContain("you said one, two.");
  expect((await session(chat)).currentRunId).toBe(currentRunId);

  // Another client of the same person has no part in it.
  const other = await must(call("GET", `/api/v1/sessions/${chat}`, a.devKey));
  expect(other.taskIdentifier).toBe("my-chat");

  const closed = await ask(mine, "close_agent_chat", { chatId: chat });
  expect(closed).toMatchObject({ isError: false, text: expect.stringContaining(id) });
  await refusedTo(mine, "send_agent_message", { chatId: chat, message: "three" }, /No active chat/);
  await until(() => must(call("GET", `/api/v3/runs/${currentRunId}`, a.devKey)), ({ status }) => status === "COMPLETED", 30_000);

  // The session is open still, and the same client goes on with it, without hearing the old answers again.
  await start(chat);
  const again = await say(chat, "three");
  expect(again).toContain("three.");
  expect(again).not.toContain("you said one.");
}, 180_000);

test("a chat needs an agent that is there, and a session that is open", async () => {
  await approveAndDo(mine, me, "start_agent_chat", inDev({ agentId: "nobody", chatId: crypto.randomUUID() })).then(
    () => expect.unreachable("an agent that is not there was started"),
    (error: Error) => expect(error.message).toMatch(/not found/),
  );
  const taken = crypto.randomUUID();
  await must(call("POST", "/api/v1/sessions", a.devKey, { type: "chat.agent", externalId: taken, taskIdentifier: "my-chat", triggerConfig: { basePayload: { chatId: taken } } }));
  await start(taken).then(
    () => expect.unreachable("a session of somebody else was taken"),
    (error: Error) => expect(error.message).toMatch(/new chatId/),
  );
  const chat = crypto.randomUUID();
  await start(chat);
  await must(call("POST", `/api/v1/sessions/${chat}/close`, a.devKey, {}));
  expect(await ask(mine, "send_agent_message", { chatId: chat, message: "hello" })).toMatchObject({ isError: true, text: expect.stringMatching(/closed/) });
}, 120_000);

test("a slow answer is not mixed with the next message", async () => {
  const chat = crypto.randomUUID();
  await start(chat);
  const slow = ask(mine, "send_agent_message", { chatId: chat, message: "slow one" });
  await Bun.sleep(5000);
  expect((await ask(mine, "send_agent_message", { chatId: chat, message: "two" })).text).toMatch(/still in progress/);
  expect((await slow).text).toContain("w199");
  expect(await say(chat, "two")).toContain("you said slow one, two.");
}, 120_000);

test("what is wrong with the server is said without asking anyone", async () => {
  expect(await ask(mine, "submit_feedback", { message: "A report of the contract tests.", type: "other", toolName: "list_runs", projectRef: a.projectRef })).toMatchObject({ isError: false, text: expect.stringContaining("Thanks") });
  await refusedTo(mine, "submit_feedback", { message: "x", type: "praise" }, /type/);
  await refusedTo(mine, "submit_feedback", { message: "x".repeat(4001) }, /4000/);
}, 30_000);
