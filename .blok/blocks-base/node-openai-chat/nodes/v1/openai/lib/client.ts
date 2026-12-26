// The one place the openai nodes talk HTTP to OpenAI (or an OpenAI-compatible provider through apiBase). `post` sends
// JSON and answers JSON, `postForm` sends multipart and answers JSON, `postForBytes` sends JSON and answers the bytes
// (audio), each throwing a common code (STANDARD.md) with `retryable` set. A 401 message echoes part of the key, so it
// is never passed on; no message carries the key.

export type Conn = { apiKey?: string; apiBase?: string; organization?: string };
export type Ctx = { connections?: { openai?: Conn } };

const RETRYABLE = new Set(["rate_limited", "upstream_unavailable"]);
const OWN = new WeakSet<Error>();
// "(retry after N s)" in a rate_limited message also goes to BLOK as retryAfterMs: the run tries again only after it.
const waitOf = (code: string, message: string) => {
  const s = code === "rate_limited" ? Number(/retry after (\d+(?:\.\d+)?) s\b/.exec(message)?.[1]) : 0;
  return s > 0 ? { retryAfterMs: Math.ceil(s * 1000) } : {};
};
export const fail = (code: string, message: string) => {
  const e = Object.assign(new Error(message), { code, retryable: RETRYABLE.has(code), ...waitOf(code, message) });
  OWN.add(e);
  return e;
};

// The common code for an answer that is not a result.
function codeFor(status: number, err: any): string {
  const kind = `${err?.type ?? ""} ${err?.code ?? ""}`;
  if (status === 429) return /quota|credit|spend|usage_limit|billing/.test(kind) ? "quota_exceeded" : "rate_limited";
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 402) return "quota_exceeded";
  if (status >= 400 && status < 500 && status !== 408) return "invalid_input";
  return "upstream_unavailable"; // 408, 5xx, 529
}

// A failure on the wire (no answer, a dropped connection, no answer in time) as a common code; ours pass through.
function wire(e: any, timeoutMs: number): Error {
  if (OWN.has(e)) return e;
  if (e?.name === "TimeoutError") return fail("timeout", `OpenAI did not answer in ${timeoutMs / 1000} s`);
  return fail("upstream_unavailable", `OpenAI did not answer (${e?.name === "TimeoutError" ? "timeout" : e?.code ?? e?.name})`);
}

function refusal(res: Response, text: string, apiKey: string): Error {
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  const err = json?.error ?? {};
  const message = res.status === 401 ? "the API key was refused" : typeof err.message === "string" ? err.message : "no message";
  const said = `HTTP ${res.status} ${err.code ?? err.type ?? ""}: ${message}`.split(apiKey).join("***");
  const code = res.ok ? "upstream_unavailable" : codeFor(res.status, err);
  return fail(code, code === "rate_limited" ? `${said} (retry after ${res.headers.get("retry-after") ?? "?"} s)` : said);
}

// Sends one POST and answers the successful Response with its body unread; any other answer throws.
async function open(ctx: Ctx, path: string, body: BodyInit, contentType: string | null, timeoutMs: number) {
  const conn = ctx.connections?.openai;
  if (!conn?.apiKey) throw fail("unauthorized", "the openai connection has no apiKey field");
  const apiKey = conn.apiKey;
  const base = (conn.apiBase ?? "https://api.openai.com/v1").replace(/\/+$/, "");
  try {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: {
        ...(contentType ? { "content-type": contentType } : {}), // FormData sets its own boundary
        authorization: `Bearer ${apiKey}`,
        ...(conn.organization ? { "openai-organization": conn.organization } : {}),
      },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw refusal(res, await res.text(), apiKey);
    return { res, apiKey };
  } catch (e) {
    throw wire(e, timeoutMs);
  }
}

// Reads a body, giving up as soon as it passes maxBytes rather than holding all of it.
async function readCapped(res: Response, maxBytes: number, tooBig: string): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      throw fail("invalid_input", tooBig);
    }
    chunks.push(value);
  }
}

async function json(ctx: Ctx, path: string, body: BodyInit, type: string | null, timeoutMs: number, maxBytes?: number, tooBig = "") {
  const { res, apiKey } = await open(ctx, path, body, type, timeoutMs);
  let text: string;
  try {
    text = maxBytes === undefined ? await res.text() : (await readCapped(res, maxBytes, tooBig)).toString("utf8");
  } catch (e) {
    throw wire(e, timeoutMs);
  }
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object") return parsed;
  } catch {}
  throw refusal(res, text, apiKey); // a 200 that is not JSON
}

export async function post(ctx: Ctx, path: string, body: unknown, timeoutMs: number, maxBytes?: number, tooBig?: string): Promise<any> {
  return json(ctx, path, JSON.stringify(body), "application/json", timeoutMs, maxBytes, tooBig);
}

export async function postForm(ctx: Ctx, path: string, form: FormData, timeoutMs: number): Promise<any> {
  return json(ctx, path, form, null, timeoutMs);
}

export async function postForBytes(ctx: Ctx, path: string, body: unknown, timeoutMs: number, maxBytes: number, tooBig: string) {
  const { res } = await open(ctx, path, JSON.stringify(body), "application/json", timeoutMs);
  try {
    return { bytes: await readCapped(res, maxBytes, tooBig), contentType: res.headers.get("content-type") ?? "" };
  } catch (e) {
    throw wire(e, timeoutMs);
  }
}

// 5 MB of data, the catalog's cap on a file in an input or output (STANDARD.md), and its base64 length.
export const MAX_BYTES = 5 * 1024 * 1024;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

// The bytes of a base64 field, refused (invalid_input) when it is not base64, empty or over 5 MB.
export function decodeBase64(value: string, field: string): Buffer {
  const clean = value.replace(/\s+/g, "");
  if (!clean || clean.length % 4 === 1 || !BASE64.test(clean)) throw fail("invalid_input", `${field} is not base64`);
  const bytes = Buffer.from(clean, "base64");
  if (bytes.length > MAX_BYTES) throw fail("invalid_input", `${field} is ${bytes.length} bytes; at most 5 MB`);
  return bytes;
}
