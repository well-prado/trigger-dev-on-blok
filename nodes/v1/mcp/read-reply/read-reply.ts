// Reads what the agent of a chat answers until it ends its turn, its run fails or the time is over. It only reads, so what it
// asks the database runs on its own each time and holds no connection while it waits.
type Input = { sessionId: string; after: number; isAwaited: boolean; waitMs: number; before?: string };
type Ctx = { sql: (text: string, params: unknown[]) => Promise<{ rows: any[] }> };
type Part = { type: string; text?: string; textId?: unknown; toolCallId?: unknown; toolName?: string; input?: unknown; output?: unknown };

const EVERY_MS = 500;
const LONGEST_VALUE = 200;
const FAILED = new Set(["FAILED", "CRASHED", "SYSTEM_FAILURE", "TIMED_OUT", "CANCELED", "EXPIRED"]);
const RECORDS = `SELECT CAST(r.number AS integer) AS number, r.header, r.body FROM sessions s, records_after(session_stream(s.environment_id, session_key(s), 'out'), CAST($2 AS bigint)) r WHERE s.id = $1`;
const RUN = `SELECT r.id, r.status, COALESCE(r.error ->> 'message', r.error ->> 'code') AS error FROM sessions s JOIN runs r ON r.id = s.current_run_id WHERE s.id = $1`;

const parse = (text: unknown) => {
  try {
    return typeof text === "string" ? JSON.parse(text) : text;
  } catch {
    return null;
  }
};
/** What a record is: a chunk of the reply, or a word to the reader. An agent of an older SDK writes that word as a chunk. */
function decode({ header, body }: { header: unknown; body: string }) {
  const control = ((parse(header) as [string, string][] | null) ?? []).find(([name]) => name === "trigger-control")?.[1];
  if (control) return { control };
  const chunk = parse(parse(body)?.data);
  const type = chunk?.type;
  return typeof type === "string" && type.startsWith("trigger:") ? { control: type.slice("trigger:".length) } : { chunk };
}
function add(parts: Part[], chunk: any) {
  const last = parts.at(-1);
  if (chunk?.type === "text-delta" && typeof chunk.delta === "string") {
    if (last?.type === "text" && last.textId === chunk.id) last.text += chunk.delta;
    else parts.push({ type: "text", textId: chunk.id, text: chunk.delta });
  } else if (chunk?.type === "tool-input-available" && typeof chunk.toolName === "string") {
    parts.push({ type: "tool", toolCallId: chunk.toolCallId, toolName: chunk.toolName, input: chunk.input });
  } else if (chunk?.type === "tool-output-available") {
    const called = parts.find((part) => part.type === "tool" && part.toolCallId === chunk.toolCallId);
    if (called) called.output = chunk.output;
  }
}
const short = (value: unknown) => {
  const text = JSON.stringify(value);
  return text.length > LONGEST_VALUE ? `${text.slice(0, LONGEST_VALUE)}…` : text;
};
const written = (parts: Part[]) =>
  parts
    .map(({ text, toolName, input, output }) => (toolName ? [`[Tool: ${toolName}]`, input != null && `Input: ${short(input)}`, output != null && `Output: ${short(output)}`].filter(Boolean).join("\n") : text))
    .filter(Boolean)
    .join("\n\n");

export default async function execute({ sessionId, after, isAwaited, waitMs, before }: Input, ctx: Ctx) {
  const run = async () => (await ctx.sql(RUN, [sessionId])).rows[0] as { id: string; status: string; error: string | null } | undefined;
  if (!isAwaited) return { text: before ?? "", isOver: before === undefined, lastSeen: after, runId: (await run())?.id ?? null, failure: null };

  const until = Date.now() + waitMs;
  let parts: Part[] = [];
  let lastSeen = after;
  for (;;) {
    // The run first: what it wrote before it failed is then in the records.
    const now = await run();
    const hasFailed = now !== undefined && FAILED.has(now.status);
    const isLast = hasFailed || Date.now() >= until;
    for (const record of (await ctx.sql(RECORDS, [sessionId, lastSeen])).rows) {
      lastSeen = record.number;
      const { control, chunk } = decode(record);
      if (control === "turn-complete") return { text: written(parts), isOver: true, lastSeen, runId: now?.id ?? null, failure: null };
      // Another version of the agent answers from the start.
      if (control === "upgrade-required") parts = [];
      add(parts, chunk);
    }
    if (isLast) return { text: written(parts), isOver: hasFailed, lastSeen, runId: now?.id ?? null, failure: hasFailed ? `${now.status}: ${now.error ?? "no error message"}` : null };
    await new Promise((wake) => setTimeout(wake, Math.min(EVERY_MS, Math.max(until - Date.now(), 0))));
  }
}
