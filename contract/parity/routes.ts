// The API routes the original has, read from its code, beside ours, read from our workflows. A route of the original with no
// answer here is either in `LEFT_OUT`, with the reason, or a gap, and a gap makes this fail.
//   bun routes.ts <a checkout of the original at the pinned version>
import { Glob } from "bun";
import { join } from "node:path";

const source = process.argv[2];
if (!source) throw new Error("say where the original's code is");
const root = join(import.meta.dir, "../..");
const API = /^(api|engine|realtime|otel|webhooks|admin\.api|healthcheck|metrics)(\.|$)/;

/** What this server does not answer on purpose, and why. */
const LEFT_OUT: [RegExp, string][] = [
  [/^\/admin\//, "the back office of Trigger.dev's own staff"],
  [/dashboard-agent|billing|activate-free-plan|\/plain\/|\/mock$|trusted-(publishing|deploys)|\/vercel\/|webhooks\/v1\/accounts|repo\/snapshot/, "services of Trigger.dev's cloud"],
  [/secret-proxy/, "secrets kept from the code of a run, off by default in the original (`SECRET_PROXY_ENABLED`)"],
  [/artifacts$|artifact-url|build-args|build-env-vars|remote-build-provider-status/, "the hosted builder: here the CLI builds on the machine that deploys"],
  [/packets\/\*/, "a name with folders whose slashes are not encoded: the SDK always encodes them"],
  [/deployments\/latest/, "deployments without a build, which the CLI of 4.9.10 does not make"],
  [/\/locate\/|logs\/download/, "nothing in the SDK or the CLI of 4.9.10 asks for it"],
  [/^\/metrics$/, "BLOK's host answers it"],
];

/** Remix's flat files: dots are slashes, `$x` a parameter, `$` alone the rest, a trailing `_` only stops nesting. */
const pathOf = (file: string) =>
  "/" + file.replace(/\.tsx?$/, "").replace(/\._index$/, "").split(".").map((part) => (part === "$" ? "*" : part.startsWith("$") ? ":" : part.replace(/_$/, ""))).join("/");
const shape = (path: string) => path.replace(/[:*][^/]*/g, ":");

const theirs: { method: string; path: string; file: string }[] = [];
for (const file of new Glob("*.{ts,tsx}").scanSync(join(source, "apps/webapp/app/routes"))) {
  if (!API.test(file) || file.includes(".test.")) continue;
  const code = await Bun.file(join(source, "apps/webapp/app/routes", file)).text();
  const path = pathOf(file);
  if (/export (const|async function|function) (\{[^}]*\bloader\b|loader)|export \{[^}]*\bloader\b/.test(code)) theirs.push({ method: "GET", path, file });
  if (/export (const|async function|function) (\{[^}]*\baction\b|action)|export \{[^}]*\baction\b/.test(code)) {
    const named = [...new Set([...code.matchAll(/["'](POST|PUT|PATCH|DELETE)["']|^ +(POST|PUT|PATCH|DELETE):/gm)].map(([, text, key]) => (text ?? key)!))];
    for (const method of named.length > 0 ? named : ["POST"]) theirs.push({ method, path, file });
  }
}
const ours = new Map<string, string>();
for (const file of new Glob("workflows/**/*.json").scanSync(root)) {
  if (file.endsWith(".test.json")) continue;
  const http = (await Bun.file(join(root, file)).json()).trigger?.http;
  for (const route of http ? [http, ...(http.aliases ?? [])] : []) ours.set(`${route.method ?? http.method} ${shape(route.path ?? http.path)}`, file);
}
const missing = theirs.filter(({ method, path }) => !ours.has(`${method} ${shape(path)}`)).toSorted((a, b) => (a.path < b.path ? -1 : 1));
// A GET on a route that only acts answers 405 on both servers.
const acts = new Set(theirs.filter(({ method }) => method !== "GET").map(({ path }) => path));
const reason = ({ method, path }: { method: string; path: string }) => LEFT_OUT.find(([pattern]) => pattern.test(path))?.[1] ?? (method === "GET" && acts.has(path) ? "only refuses the method, as here" : undefined);
const gaps = missing.filter((route) => !reason(route));
console.log(`the original: ${theirs.length} routes; found here: ${theirs.length - missing.length}; left out: ${missing.length - gaps.length}; gaps: ${gaps.length}`);
for (const [why, routes] of Object.entries(Object.groupBy(missing, (route) => reason(route) ?? "GAP"))) {
  console.log(`\n${why} (${routes!.length})`);
  for (const { method, path, file } of routes!) console.log(`  ${method} ${path}  ${file}`);
}
process.exit(gaps.length > 0 ? 1 : 0);
