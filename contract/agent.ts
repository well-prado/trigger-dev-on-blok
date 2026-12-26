// An agent of a person, which asks the MCP server that the app itself serves.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect } from "bun:test";
import type { Browser } from "./person.ts";
import { TARGET } from "./target.ts";

export const URL_OF_MCP = new URL("/mcp", process.env.MCP_URL ?? TARGET.url);
// The official then says in the answer where to approve a call, as ours always does.
URL_OF_MCP.searchParams.set("confirmation", "text");
const open: Client[] = [];
export const closeAgents = () => Promise.all(open.map((client) => client.close()));

export async function agent(token: string) {
  const client = new Client({ name: "contract", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(URL_OF_MCP, { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  open.push(client);
  return client;
}
/** Calls a tool. */
export async function ask(client: Client, name: string, args: object = {}) {
  const { content, isError } = (await client.callTool({ name, arguments: args as Record<string, unknown> })) as { content: { text?: string }[]; isError?: boolean };
  return { text: content.map((part) => part.text ?? "").join("\n"), isError: isError === true };
}

export const linkIn = (text: string) => new URL(/https?:\/\/\S+\/mcp\/confirm\/\S+/.exec(text)?.[0] ?? `no link in: ${text}`).pathname;
/** What a person's click on the page of a call does. */
export async function decide(who: Browser, path: string, decision: "approve" | "deny") {
  const page = await who.open(path);
  const csrf = /"?csrf"?[^A-Za-z0-9_-]+([A-Za-z0-9_-]{43})/.exec(await page.text())?.[1] ?? "";
  const res = await who.open(TARGET.name === "official" ? `${path}?_data=routes%2Fmcp.confirm.%24confirmationId` : path, { method: "POST", body: new URLSearchParams({ decision, csrf }) });
  return res.ok ? ((await res.json()) as { approved?: boolean; denied?: boolean }) : {};
}
/** Asks, approves, and asks again. */
export async function approveAndDo(client: Client, who: Browser, name: string, args: object) {
  const first = await ask(client, name, args);
  expect({ name, ...first }).toMatchObject({ isError: true, text: expect.stringContaining("Confirmation required") });
  expect(await decide(who, linkIn(first.text), "approve")).toMatchObject({ approved: true });
  const { text, isError } = await ask(client, name, args);
  expect({ name, text, isError }).toMatchObject({ isError: false });
  return text;
}
/** What cannot be done is refused before anyone is asked. */
export async function refusedTo(client: Client, name: string, args: object, why: RegExp) {
  const { text, isError } = await ask(client, name, args);
  expect({ name, text, isError }).toMatchObject({ isError: true, text: expect.stringMatching(why) });
  expect(text).not.toContain("/mcp/confirm/");
}
