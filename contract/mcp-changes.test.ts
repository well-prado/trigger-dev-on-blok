// The tools of the MCP server that change something: each waits for its person to approve that very call in the dashboard, once.
//   TARGET=blok bun account.ts && CHROMIUM=... TARGET=blok bun test mcp-changes.test.ts
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { agent, approveAndDo, ask, closeAgents, decide, linkIn } from "./agent.ts";
import { deployer } from "./deployer.ts";
import { closeBrowser, owner as signedIn, says, troubles, visitorPage } from "./page.ts";
import { type Browser, visitor } from "./person.ts";
import { TARGET } from "./target.ts";
import { call, must } from "./worker.ts";

let owner: Awaited<ReturnType<typeof deployer>>;
let mine: Client;
let me: Browser;
const inProd = (args: object = {}) => ({ projectRef: owner.projectRef, environment: "prod", ...args });
const waiting = (options: object = {}) => owner.trigger("a", { delay: "1h", ...options });
const run = (id: string) => must(call("GET", `/api/v3/runs/${id}`, owner.secretKey));

beforeAll(async () => {
  owner = await deployer();
  await owner.deploy([{ id: "a" }, { id: "b" }]);
  [mine, me] = await Promise.all([agent(owner.pat), signedIn()]);
}, 60_000);
afterAll(() => Promise.all([closeAgents(), closeBrowser()]));

const done = (name: string, args: object) => approveAndDo(mine, me, name, args);

test("a call waits for its person, who approves it once", async () => {
  const [id, other] = await Promise.all([waiting(), waiting()]);
  const args = inProd({ runId: id });
  const { text, isError } = await ask(mine, "cancel_run", args);
  expect(isError).toBe(true);
  const link = linkIn(text);
  // Asked again, it is the same question, and nothing happened.
  expect(linkIn((await ask(mine, "cancel_run", args)).text)).toBe(link);
  expect((await run(id)).status).toBe("DELAYED");

  // Not another person, nor the agent's own token.
  const { browser: stranger } = await visitor(`stranger-${crypto.randomUUID().slice(0, 8)}@example.com`);
  expect(await decide(stranger, link, "approve")).not.toMatchObject({ approved: true });
  const byToken = await fetch(new URL(link, TARGET.url), { method: "POST", redirect: "manual", headers: { authorization: `Bearer ${owner.pat}` }, body: new URLSearchParams({ decision: "approve" }) });
  expect(byToken.ok).toBe(false);
  expect(linkIn((await ask(mine, "cancel_run", args)).text)).toBe(link);

  expect(await decide(me, link, "approve")).toMatchObject({ approved: true });
  // The approval is for these arguments alone.
  expect(linkIn((await ask(mine, "cancel_run", inProd({ runId: other }))).text)).not.toBe(link);
  // Two calls at once: one goes through.
  const both = await Promise.all([ask(mine, "cancel_run", args), ask(mine, "cancel_run", args)]);
  expect(both.map((one) => one.isError).toSorted()).toEqual([false, true]);
  expect([(await run(id)).status, (await run(other)).status]).toEqual(["CANCELED", "DELAYED"]);
  expect(await decide(me, link, "approve")).not.toMatchObject({ approved: true });
}, 40_000);

test("a call that its person denies does nothing", async () => {
  const args = inProd({ runId: await waiting() });
  const link = linkIn((await ask(mine, "cancel_run", args)).text);
  expect(await decide(me, link, "deny")).toMatchObject({ denied: true });
  const { text, isError } = await ask(mine, "cancel_run", args);
  expect(isError).toBe(true);
  expect(text).toContain("denied");
  expect(await decide(me, link, "approve")).not.toMatchObject({ approved: true });
  expect((await run(args.runId as never)).status).toBe("DELAYED");
}, 30_000);

test("the page says what the agent asks for", async () => {
  const args = inProd({ taskId: "a", payload: { apiKey: "hunter2", name: "Ada" }, options: { delay: "1h" } });
  const { text } = await ask(mine, "trigger_task", args);
  const page = await visitorPage(me.cookies);
  await page.goto(linkIn(text));
  await says(page, /Approve .trigger_task/);
  const shown = await page.locator("pre").innerText();
  expect(shown).toContain('"name":"Ada"');
  expect(shown).not.toContain("hunter2");
  await page.getByRole("button", { name: "Approve" }).click();
  await says(page, "return to your client and run the tool again");
  expect((await ask(mine, "trigger_task", args)).isError).toBe(false);
  await page.goto(page.url());
  await says(page, "Confirmation link is no longer valid");
  expect(troubles).toEqual([]);
}, 60_000);

test("runs are triggered, replayed and changed", async () => {
  const idIn = (text: string, not = "") => text.match(/run_[a-z0-9]+/g)!.find((id) => id !== not)!;
  const first = idIn(await done("trigger_task", inProd({ taskId: "a", payload: { n: 1 }, options: { delay: "1h", tags: ["x"], idempotencyKey: "k1" } })));
  expect(await run(first)).toMatchObject({ taskIdentifier: "a", payload: { n: 1 }, tags: ["x"], status: "DELAYED", idempotencyKey: "k1" });

  await done("add_run_tags", inProd({ runId: first, tags: ["y"] }));
  await done("update_run_metadata", inProd({ runId: first, metadata: { a: 1 } }));
  await done("update_run_metadata", inProd({ runId: first, operations: [{ type: "increment", key: "a", value: 2 }] }));
  await done("reschedule_run", inProd({ runId: first, delay: "3h" }));
  await done("reset_run_idempotency_key", inProd({ runId: first }));
  const now = await run(first);
  expect(now).toMatchObject({ tags: ["x", "y"], metadata: { a: 3 } });
  expect(now.idempotencyKey).toBeUndefined();
  expect(Date.parse(now.delayedUntil) - Date.now()).toBeGreaterThan(2.9 * 3_600_000);

  const again = idIn(await done("replay_run", inProd({ runId: first, delay: "1h", tags: ["z"] })), first);
  expect(await run(again)).toMatchObject({ taskIdentifier: "a", payload: { n: 1 }, tags: ["z"] });

  const batch = await done("batch_trigger_tasks", inProd({ items: [{ taskId: "a", payload: 1, options: { delay: "1h" } }, { taskId: "b", payload: 2, options: { delay: "1h" } }] }));
  const { runs } = await must(call("GET", `/api/v1/batches/${/batch_[a-z0-9]+/.exec(batch)![0]}`, owner.secretKey));
  expect((await Promise.all(runs.map(run))).map(({ taskIdentifier, payload }: any) => [taskIdentifier, payload]).toSorted()).toEqual([["a", 1], ["b", 2]]);
}, 90_000);

test("a call that cannot be done is refused before anyone is asked", async () => {
  const { text, isError } = await ask(mine, "cancel_run", inProd({ runId: "run_nothing" }));
  expect(isError).toBe(true);
  expect(text).toMatch(/not found/i);
  expect(text).not.toContain("/mcp/confirm/");
});
