// The form of the test and replay pages, as the options a trigger call has. After testTask.ts and replayTask.ts of
// Trigger.dev 4.9.10 (Apache-2.0, see NOTICE).
import { WINDOW, windowOf } from "../../runs/options/options.mjs";

const MACHINES = ["micro", "small-1x", "small-2x", "medium-1x", "medium-2x", "large-1x", "large-2x"];

function refuse(code, message) {
  return Object.assign(new Error(message), { code });
}
function json(text, code, message) {
  if (typeof text !== "string" || text.trim() === "") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw refuse(code, message);
  }
}
/** A number of the form; an empty field and a zero ask for nothing. */
function amount(form, name, least = 0) {
  const value = form[name] === "" || form[name] === undefined || form[name] === null ? undefined : Number(form[name]);
  if (value === undefined) return undefined;
  if (!Number.isFinite(value) || value < least) throw refuse("invalid_number", `${name} must be a number of at least ${least}`);
  return value || undefined;
}
const said = (value) => (typeof value === "string" && value.trim() !== "" ? value : undefined);

function tagsOf(value) {
  const tags = (Array.isArray(value) ? value : (value ?? "").split(",")).map((tag) => tag.trim()).filter(Boolean);
  if (tags.length > 10) throw refuse("invalid_tags", "Maximum 10 tags allowed");
  if (tags.some((tag) => tag.length > 128)) throw refuse("invalid_tags", "Each tag must be at most 128 characters long");
  return tags.length ? tags : undefined;
}

/** The payload to send: the one typed, keeping what the old one said of its types, or the old one as it is. */
function payloadOf(form, old) {
  const typed = json(form.payload, "invalid_payload", "Payload must be a valid JSON string");
  if (typed === undefined) return old?.payloadType === "application/json" ? { payload: old.payload === null ? undefined : JSON.parse(old.payload) } : { payload: old?.payload, payloadType: old?.payloadType };
  if (old?.payloadType === WINDOW) return { payload: windowOf(typed), payloadType: WINDOW };
  if (old?.payloadType !== "application/super+json") return { payload: typed };
  return { payload: JSON.stringify({ ...JSON.parse(old.payload), json: typed }), payloadType: old.payloadType };
}

/** What a run of a schedule gets, packed as the SDK packs it (superjson): dates are text, and `meta` says where they are. */
function scheduleOf(form) {
  const [timestamp, lastTimestamp] = [form.timestamp, form.lastTimestamp].map((text) => (said(text) ? new Date(text) : undefined));
  if (!timestamp || Number.isNaN(timestamp.getTime()) || Number.isNaN(lastTimestamp?.getTime())) throw refuse("invalid_payload", "The timestamps must be dates");
  const json = { scheduleId: "sched_1234", type: "IMPERATIVE", timestamp, lastTimestamp, timezone: said(form.timezone) ?? "UTC", externalId: said(form.externalId), upcoming: [] };
  return { payload: JSON.stringify({ json, meta: { values: { timestamp: ["Date"], ...(lastTimestamp ? { lastTimestamp: ["Date"] } : {}) } } }), payloadType: "application/super+json" };
}

/** The items of a test of a buffered task: the payload, or each element of it. */
function itemsOf(form) {
  if ((form.bufferKey ?? "").length > 128) throw refuse("invalid_payload", "The test items are invalid");
  const typed = json(form.payload || "?", "invalid_payload", "The payload isn't valid JSON");
  const payloads = form.asArray === "on" && Array.isArray(typed) ? typed : [typed];
  if (payloads.length === 0) throw refuse("invalid_payload", "The array has no items to send");
  if (payloads.length > 1000) throw refuse("invalid_payload", "The array has more than 1,000 items");
  const [key, tags] = [form.idempotencyKey, (form.tags ?? "").split(",").map((tag) => tag.trim()).filter(Boolean)];
  const options = { test: true, ...(form.bufferKey ? { bufferKey: form.bufferKey } : {}), ...(form.region ? { region: form.region } : {}), ...(tags.length ? { tags } : {}) };
  // One key for each item, or only the first of them would count.
  return payloads.map((payload, index) => ({ payload, options: key ? { ...options, idempotencyKey: payloads.length > 1 ? `${key}-${index}` : key } : options }));
}

export default function execute({ form, old }) {
  if (form.formAction === "run-buffered") return { payload: null, options: {}, batches: [itemsOf(form)] };
  if (said(form.machine) && !MACHINES.includes(form.machine)) throw refuse("invalid_machine", "Invalid machine");
  const { payload, payloadType } = form.triggerSource === "SCHEDULED" ? scheduleOf(form) : payloadOf(form, old);
  const metadata = json(form.metadata, "invalid_metadata", "Metadata must be a valid JSON string") ?? (old ? {} : undefined);
  // The items of a window were accepted once, so its run does not expire.
  const ttl = amount(form, "ttlSeconds") ?? (old?.payloadType === WINDOW ? 0 : undefined);
  const options = {
    payloadType,
    metadata,
    tags: tagsOf(form.tags) ?? old?.tags ?? undefined,
    queue: said(form.queue) ? { name: form.queue } : old?.queue ? { name: old.queue } : undefined,
    concurrencyKey: said(form.concurrencyKey),
    delay: amount(form, "delaySeconds") && `${Math.floor(amount(form, "delaySeconds"))}s`,
    ttl,
    idempotencyKey: said(form.idempotencyKey),
    idempotencyKeyTTL: amount(form, "idempotencyKeyTTLSeconds") && `${Math.floor(amount(form, "idempotencyKeyTTLSeconds"))}s`,
    maxAttempts: amount(form, "maxAttempts", 1),
    maxDuration: amount(form, "maxDurationSeconds"),
    machine: said(form.machine),
    region: said(form.region) ?? old?.region ?? undefined,
    priority: amount(form, "prioritySeconds"),
    lockToVersion: said(form.version) === "latest" ? undefined : said(form.version),
    test: old ? old.isTest : true,
  };
  return { payload: payload ?? null, options: Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined)), batches: [] };
}
