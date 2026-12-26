// One call to ClickHouse's HTTP interface, with the address and the credential of the `clickhouse` connection.
export type Context = { connections: { clickhouse?: { url: string; user?: string; password?: string } } };
type Call = {
  sql: string;
  params?: Record<string, unknown>;
  settings?: Record<string, string | number>;
  /** The data of an INSERT, a JSON object on each line. */
  lines?: string;
  timeoutMs?: number;
};

/** ClickHouse read the statement and would not run it. `type` is its own name for why. */
export class Refused extends Error {
  constructor(message: string, readonly type?: string) {
    super(message);
  }
}
export const fail = (code: string, message: string) => Object.assign(new Error(message), { code });

const ESCAPES: Record<string, string> = { "\\": "\\\\", "'": "\\'", "\n": "\\n", "\r": "\\r", "\t": "\\t", "\0": "\\0", "\b": "\\b", "\f": "\\f" };
const escaped = (text: string) => text.replace(/[\\'\n\r\t\0\b\f]/g, (c) => ESCAPES[c]!);
const inside = (value: unknown): string => (value === null ? "NULL" : Array.isArray(value) ? `[${value.map(inside).join(",")}]` : typeof value === "string" ? `'${escaped(value)}'` : String(value));
/** A value goes beside the statement, never in it. */
const param = (value: unknown) =>
  value === null || value === undefined ? "\\N" : value instanceof Date ? String(value.getTime() / 1000) : Array.isArray(value) ? inside(value) : escaped(String(value));

export async function call(ctx: Context, { sql, params = {}, settings = {}, lines, timeoutMs = 60_000 }: Call): Promise<{ text: string; summary: Record<string, string> }> {
  const { url, user = "default", password = "" } = ctx.connections.clickhouse!;
  const query = new URLSearchParams({ ...(lines === undefined ? {} : { query: sql }), ...Object.fromEntries(Object.entries(settings).map(([name, value]) => [name, String(value)])) });
  for (const [name, value] of Object.entries(params)) query.set(`param_${name}`, param(value));
  let answer: Response, text: string;
  try {
    answer = await fetch(`${url.replace(/\/$/, "")}/?${query}`, {
      method: "POST",
      headers: { authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}` },
      body: lines ?? sql,
      signal: AbortSignal.timeout(timeoutMs),
    });
    text = await answer.text();
  } catch (err) {
    // Its own words may hold the address.
    throw fail("upstream_unavailable", `ClickHouse did not answer (${(err as Error).name})`);
  }
  if (answer.ok && !answer.headers.has("x-clickhouse-exception-code")) return { text, summary: JSON.parse(answer.headers.get("x-clickhouse-summary") ?? "{}") };
  // As the original's client reads it: Code: 215. DB::Exception: <why>. (NOT_AN_AGGREGATE) (version ...)
  const said = /(?:Code|Error): \d+.*Exception: (.+)\(((?=.+[A-Z]{3})[A-Z0-9_]+?)\)/s.exec(text);
  if (!said || said[2] === "AUTHENTICATION_FAILED") throw fail("upstream_unavailable", `ClickHouse answered ${answer.status}`);
  throw new Refused(said[1]!, said[2]);
}
