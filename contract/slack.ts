// A Slack of our own, which keeps what it is told. The official server knows Slack only by its address, so `official/up.sh` leads
// that name to this machine and gives the server the certificate used here; ours takes another address in SLACK_URL.
//   Our server under test needs, and must be able to reach the address:
//     SLACK_URL=http://<this machine>:3090 SLACK_CLIENT_ID=contract
//     blokctl connection add http --name slack-app --field authorization="Basic $(printf contract:contract-secret | base64)"
import { existsSync, readFileSync } from "node:fs";
import { TARGET } from "./target.ts";

export type Message = { channel: string; text: string; blocks: any[]; [more: string]: unknown };

const parsed = (text: string) => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

export function fakeSlack() {
  const messages: Message[] = [];
  const codes: { code: string; redirect: string; app: string }[] = [];
  async function answer(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const json = request.headers.get("content-type")?.startsWith("application/json");
    // Slack takes what it is told in the query, as a form or as JSON; in a form each member is JSON of its own.
    const body = json ? await request.json() : Object.fromEntries([...new URLSearchParams(await request.text())].map(([name, value]) => [name, parsed(value)]));
    const said = { ...Object.fromEntries(url.searchParams), ...(body as object) } as any;
    const [kind = "", key = ""] = (request.headers.get("authorization") ?? "").split(" ");
    if (url.pathname === "/api/oauth.v2.access") {
      codes.push({ code: said.code, redirect: said.redirect_uri, app: kind === "Basic" ? atob(key) : `${said.client_id}:${said.client_secret}` });
      if (said.code !== "good") return Response.json({ ok: false, error: "invalid_code" });
      return Response.json({
        ok: true, access_token: "bot-key", token_type: "bot", scope: "chat:write", team: { id: "T1", name: "Acme" }, authed_user: { id: "U1", scope: "channels:read", access_token: "person-key", token_type: "user" },
      });
    }
    if (url.pathname === "/api/chat.postMessage") {
      if ((kind === "Bearer" ? key : said.token) !== "bot-key") return Response.json({ ok: false, error: "invalid_auth" });
      const { token, ...message } = said;
      messages.push(message);
      const times = messages.filter(({ channel }) => channel === message.channel).length;
      if (message.channel === "CBLOCKS") return Response.json({ ok: false, error: "invalid_blocks" });
      if (message.channel === "CTIRED" && times < 3) return Response.json({ ok: false, error: "internal_error" });
      return Response.json({ ok: true, channel: message.channel, ts: `1.${messages.length}` });
    }
    if (url.pathname === "/api/conversations.list") return Response.json({ ok: true, channels: [{ id: "CSALES", name: "sales", is_channel: true, is_private: false, is_archived: false, num_members: 3 }], response_metadata: { next_cursor: "" } });
    return Response.json({ ok: false, error: "unknown_method" });
  }
  const cert = "../official/.src/slack/cert.pem";
  const official = TARGET.name === "official";
  if (official && !existsSync(cert)) throw new Error("run official/up.sh: it makes the certificate of slack.com");
  const server = Bun.serve(
    official
      ? { port: 443, hostname: "0.0.0.0", fetch: answer, tls: { cert: readFileSync(cert, "utf8"), key: readFileSync("../official/.src/slack/key.pem", "utf8") } }
      : { port: 3090, hostname: "0.0.0.0", fetch: answer },
  );
  return { messages, codes, to: (channel: string) => messages.filter((message) => message.channel === channel), stop: () => server.stop(true) };
}
