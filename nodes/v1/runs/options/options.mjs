// The options of a trigger call as Trigger.dev reads them: durations, dates, defaults.
const UNITS = { w: 604_800, d: 86_400, hr: 3_600, h: 3_600, m: 60, s: 1 };
const DAY_MS = 86_400_000;
/** What a caller may ask for when it looks for runs. */
export const STATUSES = new Set(["PENDING_VERSION", "WAITING_FOR_DEPLOY", "DELAYED", "QUEUED", "DEQUEUED", "EXECUTING", "REATTEMPTING", "FROZEN", "WAITING",
  "COMPLETED", "CANCELED", "FAILED", "CRASHED", "INTERRUPTED", "SYSTEM_FAILURE", "EXPIRED", "TIMED_OUT"]);
export const MACHINES = new Set(["micro", "small-1x", "small-2x", "medium-1x", "medium-2x", "large-1x", "large-2x"]);

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

/** Seconds in "1h30m"; null when it is not a duration. */
export function seconds(text) {
  if (text.length > 100 || !/^(\d+(?:w|d|hr|h|m|s))+$/.test(text)) return null;
  const parts = Object.fromEntries([...text.matchAll(/(\d+)(hr|[wdhms])/g)].reverse().map(([, n, unit]) => [unit === "hr" ? "h" : unit, Number(n)]));
  return Object.entries(parts).reduce((sum, [unit, n]) => sum + n * UNITS[unit], 0);
}

/** 5400 as "1h30m"; null for zero. */
function duration(total) {
  let rest = Math.floor(total);
  const parts = ["w", "d", "h", "m", "s"].map((unit) => {
    const n = Math.floor(rest / UNITS[unit]);
    rest -= n * UNITS[unit];
    return n ? `${n}${unit}` : "";
  });
  return parts.join("") || null;
}

const iso = (ms) => (Number.isFinite(ms) && Math.abs(ms) < 8.64e15 ? new Date(ms).toISOString() : null);
const later = (text, now) => {
  const s = seconds(text);
  return s === null ? null : iso(now + s * 1000);
};

/** A delay is a date to come or a duration; anything else is no delay, as on the official server. */
function delayedUntil(delay, now) {
  if (!delay) return null;
  const at = new Date(delay).getTime();
  if (Number.isNaN(at)) {
    const until = later(String(delay), now);
    return until === null && seconds(String(delay)) !== null ? fail("delay_too_far", "Delay is too far in the future") : until;
  }
  return at > now ? iso(at) : null;
}

const DURATIONS = `{number}s, {number}m, {number}h or {number}hr, {number}d, {number}w, optionally combined (for example "2h30m").`;

/** What a trigger asks of the delayed run that holds its key. Without room between the two delays every trigger would make its own run. */
function debounced({ debounce, delay: asked }, until) {
  if (!debounce) return null;
  const { key, delay, mode, maxDelay } = debounce;
  // An item of a batch comes with no other check of its options.
  if (typeof key !== "string" || key.length > 512 || typeof delay !== "string" || !["leading", "trailing", undefined].includes(mode) || !["string", "undefined"].includes(typeof maxDelay)) {
    fail("invalid_debounce", "debounce needs a key of at most 512 characters and a delay; mode is leading or trailing, and maxDelay a duration");
  }
  const delaySeconds = seconds(delay);
  // A delay that is over already is still one.
  const from = asked ?? delay;
  if (!until && seconds(String(from)) === null && Number.isNaN(new Date(from).getTime())) fail("invalid_debounce", `Debounce requires a valid delay duration. Provided: ${delay}`);
  if (delaySeconds === null) {
    fail("invalid_debounce", `Invalid debounce delay: ${delay}. debounce.delay must be a duration, not a date, because it is re-applied every time the run is pushed back. Supported formats: ${DURATIONS}`);
  }
  const maxDelaySeconds = maxDelay === undefined ? null : seconds(maxDelay);
  if (maxDelay !== undefined && maxDelaySeconds === null) fail("invalid_debounce", `Invalid debounce maxDelay: ${maxDelay}. Supported formats: ${DURATIONS}`);
  if (maxDelaySeconds !== null && maxDelaySeconds <= delaySeconds) {
    fail(
      "invalid_debounce",
      `debounce.maxDelay (${maxDelay}) must be longer than debounce.delay (${delay}). A debounced run is only pushed back while it stays inside maxDelay, so with these values every trigger would create its own run.`,
    );
  }
  return { key, delay, mode: mode ?? "leading", maxDelay: maxDelay ?? null, delaySeconds, maxDelaySeconds };
}

export function packet(value, type) {
  if (value === undefined || value === null) return null;
  if (type === "application/json") return JSON.stringify(value);
  return typeof value === "string" ? value : null;
}

/** The type of what the run of a window gets: the items of a buffered task, each packed in its own type. */
export const WINDOW = "application/x-trigger-buffer+json";

/** What a window's run is given in place of its items: a list, as JSON or as the text of superjson. */
export function windowOf(list, type = "application/json") {
  const items = type === "application/super+json" ? unpack(list) : Array.isArray(list) && list.map((item) => ({ data: JSON.stringify(item), dataType: type }));
  return items ? JSON.stringify({ items }) : fail("not_a_list", "A buffered task's run replays with an array of items");
}

/** The items of a list in superjson, each packed alone with its part of the notes on types; null when it is no list. */
function unpack(text) {
  let list;
  try {
    list = JSON.parse(text);
  } catch {}
  if (!Array.isArray(list?.json)) return null;
  const { values = {}, v } = list.meta ?? {};
  return list.json.map((item, i) => {
    const inside = Object.entries(values).filter(([path]) => path.startsWith(`${i}.`)).map(([path, note]) => [path.slice(`${i}.`.length), note]);
    const notes = values[i] ?? (inside.length > 0 ? Object.fromEntries(inside) : undefined);
    return { data: JSON.stringify({ json: item, ...(notes && { meta: { values: notes, ...(v && { v }) } }) }), dataType: "application/super+json" };
  });
}

/** Whether a caller may name this file as a payload: one of its own environment (see find_packet), and never a public token. */
export function mayUse(value, options, environmentId, isPublic) {
  if (options?.payloadType !== "application/store" || typeof value !== "string") return true;
  const path = value.replace(/^[a-z0-9]+:\/\//, "");
  return !isPublic && (!path.startsWith("env/") || path.startsWith(`env/${environmentId}/`));
}

/** Metadata comes as an object, or as the text of one from the SDK. */
function metadata(value, type) {
  if (value === undefined || value === null) return null;
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (type !== "application/json") return text;
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return text;
  } catch {}
  return fail("invalid_metadata", "Invalid metadata");
}

const LIMIT_NAME = /^[a-zA-Z0-9_-]{1,122}$/;

/** What is asked of the limits a run holds, as `choose_limits` reads it; null leaves the ones of its task. */
function limits({ concurrency, gates, concurrencyKey }) {
  const byLimit = concurrencyKey && typeof concurrencyKey === "object";
  if (byLimit && !concurrencyKey.default) {
    fail("invalid_limit", "concurrencyKey needs a `default` key: runs are queued and scheduled fairly per default key, and limits without their own entry use it.");
  }
  const { default: _, ...keys } = byLimit ? concurrencyKey : {};
  const hasKeys = Object.keys(keys).length > 0;
  if (!concurrency && !gates && !hasKeys) return null;
  // An item of a batch comes with no other check of its options.
  if ((concurrency && !(Array.isArray(concurrency) && concurrency.length <= 2)) || (gates && !(Array.isArray(gates) && gates.length <= 3 && gates.every((gate) => typeof gate?.queue === "string")))) {
    fail("invalid_limit", "A run is given at most two concurrency limits, as a list of their names");
  }
  const wrong = [...(concurrency ?? []), ...Object.keys(keys)].find((name) => !LIMIT_NAME.test(name));
  if (wrong !== undefined) fail("invalid_limit", `Invalid concurrency limit name "${wrong}": names are 1-122 characters using only letters, numbers, underscores and hyphens.`);
  return { ...(concurrency && { names: concurrency }), ...(gates && { gates }), ...(hasKeys && { keys }) };
}

const runKey = (key) => (key === undefined || key === null ? null : String(typeof key === "object" ? key.default : key));

/** The name a queue is kept under, as the official server cleans it. */
const queueName = (name) => name?.replace(/[^a-zA-Z0-9_\-/]/g, "").slice(0, 128) || null;

/** Postgres keeps no text with a NUL or half of a pair. Payloads and metadata are kept as JSON, where both are escaped. */
const unstorable = (value) =>
  typeof value === "string" ? value.includes("\0") || !value.isWellFormed() : value !== null && typeof value === "object" && Object.entries(value).some(([key, one]) => unstorable(key) || unstorable(one));

/** The values a run is stored with. Throws `too_many_tags`, `delay_too_far`, `invalid_debounce`, `invalid_metadata` or `invalid_limit`. */
export function prepare({ payload, options, idempotencyKey, idempotencyKeyTTL }, now) {
  const o = options ?? {};
  const tags = (typeof o.tags === "string" ? [o.tags] : (o.tags ?? [])).filter((tag) => tag.trim());
  if (tags.length > 10) fail("too_many_tags", `Runs can only have 10 tags, you're trying to set ${tags.length}.`);
  const { metadata: _, ...kept } = o;
  if (unstorable({ ...kept, idempotencyKey })) fail("invalid_limit", "Request contains a NUL character or an unpaired surrogate, which can't be stored");
  const until = delayedUntil(o.delay ?? o.debounce?.delay, now);
  const debounce = debounced(o, until);
  const payloadType = o.payloadType ?? "application/json";
  const metadataType = o.metadataType ?? "application/json";
  const ttl = typeof o.ttl === "number" ? (duration(o.ttl) ?? "0") : (o.ttl ?? null); // "0" asks for none, not even its task's
  const key = idempotencyKey ?? o.idempotencyKey ?? null;
  return {
    payload: packet(payload, payloadType),
    payloadType,
    metadata: metadata(o.metadata, metadataType),
    metadataType,
    tags: [...new Set(tags)],
    queue: queueName(o.queue?.name),
    delayedUntil: until,
    debounce,
    ttl,
    ttlSeconds: ttl === null ? null : seconds(ttl),
    maxAttempts: o.maxAttempts ?? null,
    maxDurationSeconds: o.maxDuration == null ? null : Math.max(5, Math.floor(o.maxDuration)),
    priorityMs: Math.round((o.priority ?? 0) * 1000),
    idempotencyKey: key,
    idempotencyOptions: key === null ? null : (o.idempotencyKeyOptions ?? null),
    idempotencyExpiresAt: key === null ? null : (later(idempotencyKeyTTL ?? o.idempotencyKeyTTL ?? "", now) ?? iso(now + 30 * DAY_MS)),
    concurrencyKey: runKey(o.concurrencyKey),
    limits: limits(o),
    machine: o.machine ?? null,
    isTest: o.test ?? false,
    parentRunId: o.parentRunId ?? null,
    lockedVersion: o.lockToVersion || null,
    externalDeploymentId: o.externalDeploymentId?.trim() || null,
    region: o.region || null,
  };
}
