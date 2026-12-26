// Sends every request of `requests.ts` to the server TARGET names and writes what it answered.
//   TARGET=official|blok bun probe.ts <file> [<words a name must have>]
import { TARGET, account } from "../target.ts";
import { makeWorld } from "./world.ts";
import { requests } from "./requests.ts";

const [file, words = ""] = process.argv.slice(2);
if (!file) throw new Error("say which file to write");
const world = await makeWorld();
const url = account().url;
const HEADERS = ["content-type", "access-control-allow-origin", "access-control-allow-methods", "access-control-allow-headers", "access-control-expose-headers", "x-should-retry", "location", "allow", "x-trigger-jwt-claims", "x-trigger-jwt", "cache-control"];
const answers: Record<string, unknown> = {};
let count = 0;
for (const { name, method, path, as = "key", raw, headers } of requests(world)) {
  if (!name.includes(words)) continue;
  const token = as === "none" ? null : as === "garbage" ? "tr_dev_garbage" : world[as];
  if (token === undefined) throw new Error(`the world has no "${as}"`);
  const from = performance.now();
  let answer: object;
  try {
    const res = await fetch(new URL(encodeURI(path), url), {
      method, body: raw, redirect: "manual", signal: AbortSignal.timeout(15_000),
      headers: { "x-trigger-api-version": "2025-07-16", ...(raw === undefined ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    });
    const text = res.headers.get("content-type")?.startsWith("text/event-stream") ? (await res.body?.cancel(), "(a stream)") : await res.text();
    let body: unknown = text.slice(0, 2000);
    try { body = JSON.parse(text); } catch {}
    answer = { status: res.status, headers: Object.fromEntries(HEADERS.flatMap((header) => (res.headers.has(header) ? [[header, res.headers.get(header)]] : []))), body };
  } catch (error) {
    answer = { status: 0, headers: {}, body: String(error).slice(0, 100) };
  }
  let key = name;
  for (let again = 2; key in answers; again += 1) key = `${name} (${again})`;
  answers[key] = { ...answer, sent: raw?.slice(0, 400), ms: Math.round(performance.now() - from) };
  if (++count % 500 === 0) console.error(`${TARGET.name}: ${count}`);
}
await Bun.write(file, JSON.stringify({ world, answers }, null, 1));
console.log(`${TARGET.name}: ${count} answers in ${file}`);
process.exit(0);
