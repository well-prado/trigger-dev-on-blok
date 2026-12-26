// Compares two files of `probe.ts` and says what differs, the same difference once with how often it was seen.
//   bun diff.ts <the original's> <ours> [--all]      --all names every request of a difference
type Answer = { status: number; headers: Record<string, string>; body: unknown; sent?: string };
type File = { world: Record<string, string>; answers: Record<string, Answer> };
const [theirs, ours] = (await Promise.all(process.argv.slice(2, 4).map((path) => Bun.file(path).json()))) as [File, File];
const all = process.argv.includes("--all");

/** What each server names in its own way: ids, keys, times, addresses. */
function plain(value: unknown, world: Record<string, string>): unknown {
  if (typeof value === "string") {
    let text = value;
    for (const [name, known] of Object.entries(world).toSorted(([, a], [, b]) => b.length - a.length)) if (known.length > 5 && !["version", "oldVersion", "deployedVersion"].includes(name)) text = text.replaceAll(known, `<${name}>`);
    return text
      .replace(/https?:\/\/[^\s"/]+/g, "<url>")
      .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, "<jwt>")
      .replace(/\b(run|batch|waitpoint|snapshot|deployment|worker|sched|queue|session|task|bulk|error|proj|env|alert|dashboard|org|user|tok|invite|widget|token|delivery|endpoint|envvar|artifact)_[A-Za-z0-9]{12,}/g, "<$1 id>")
      .replace(/\btr_(dev|prod|stg|preview|pat|uat)_\w+/g, "<$1 key>")
      .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|\+00:00)?/g, "<time>")
      .replace(/\b[cr][a-z0-9]{24}\b/g, "<cuid>")
      .replace(/\b[0-9a-f]{32}\b/g, "<hex32>").replace(/\b[0-9a-f]{16}\b/g, "<hex16>")
      .replace(/[\w.-]+-[0-9a-f]{6,8}(-\w+)?@example\.com/g, "<email>")
      .replace(/(Worker|Workers|Contract|Deployer) [0-9a-f]{6,8}/g, "$1 <n>").replace(/(worker|workers|contract|deployer)-[0-9a-f]{6,8}(-\w{4})?/g, "$1-<n>");
  }
  if (Array.isArray(value)) return value.map((one) => plain(one, world));
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, one]) => [plain(key, world), /(durationMs|costInCents|CostInCents|duration|secondsUntilReset)$/.test(key) && typeof one === "number" ? "<number>" : plain(one, world)]));
  return value;
}
/** Every place where two values differ. */
function* places(a: unknown, b: unknown, at = ""): Generator<string> {
  if (Object.is(a, b)) return;
  const show = (value: unknown) => (value === undefined ? "nothing" : JSON.stringify(value).slice(0, 220));
  const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object";
  if (isObject(a) && isObject(b) && Array.isArray(a) === Array.isArray(b)) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) yield* places(a[key], b[key], `${at}.${Array.isArray(a) ? "[]" : key}`);
  } else yield `${at || "body"}: ${show(a)} / ${show(b)}`;
}

const kinds = { status: new Map<string, string[]>(), body: new Map<string, string[]>(), headers: new Map<string, string[]>() };
const note = (kind: keyof typeof kinds, what: string, name: string) => kinds[kind].set(what, [...(kinds[kind].get(what) ?? []), name]);
let same = 0;
let compared = 0;
for (const [name, a] of Object.entries(theirs.answers)) {
  const b = ours.answers[name];
  if (!b) continue;
  compared += 1;
  const route = name.replace(/( as |, | \{| null$).*$/, "");
  let differs = false;
  if (a.status !== b.status) {
    differs = true;
    const say = ({ status, body }: Answer, world: File["world"]) => `${status} ${JSON.stringify(plain(body, world)).slice(0, 200)}`;
    note("status", `${route}\n    original ${say(a, theirs.world)}\n    ours     ${say(b, ours.world)}`, name);
  } else for (const place of places(plain(a.body, theirs.world), plain(b.body, ours.world))) (differs = true), note("body", `${route} ${a.status} ${place}`, name);
  for (const place of places(plain(a.headers, theirs.world), plain(b.headers, ours.world))) note("headers", `${a.status} ${place}`, name);
  if (!differs) same += 1;
}
console.log(`${compared} requests compared: ${same} with the same status and body`);
for (const [kind, found] of Object.entries(kinds)) {
  console.log(`\n== ${kind}: ${found.size} kinds of difference in ${[...found.values()].flat().length} places`);
  for (const [what, names] of [...found].toSorted(([, a], [, b]) => b.length - a.length)) console.log(`${String(names.length).padStart(5)}  ${what}\n         e.g. ${(all ? names : names.slice(0, 1)).join("\n              ")}`);
}
