import { packet, seconds } from "../../runs/options/options.mjs";

const MAX_ITEM_BYTES = 128 * 1024;
const HOUR_MS = 3_600_000;
const [MIN_DELAY_MS, MAX_DELAY_MS] = [1_000, 15 * 60_000];
/** What only a run can be told: many items share one. */
const OF_A_RUN = ["metadata", "delay", "debounce", "ttl", "priority", "queue", "concurrencyKey", "machine", "maxDuration", "maxAttempts", "version", "resumeParentOnCompletion"];

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

/** How long a duration is; null when it is none. */
const milliseconds = (text) => {
  const s = typeof text === "string" ? seconds(text) : null;
  return s === null ? null : s * 1000;
};

function read(task, { payload, options }, where) {
  const o = options ?? {};
  const refused = OF_A_RUN.filter((name) => o[name] !== undefined);
  if (refused.length > 0) fail("invalid_item", `${where}"${task}" is a buffered task: many items share one run, so ${refused.join(", ")} can't be set per trigger. Set them on the task, and use bufferKey to split windows.`);
  const tags = typeof o.tags === "string" ? [o.tags] : (o.tags ?? []);
  if (tags.length > 10) fail("invalid_item", `${where}an item can have up to 10 tags, got ${tags.length}.`);
  const dataType = o.payloadType ?? "application/json";
  // Unlike a run's, a payload that is null is the JSON null.
  const data = dataType === "application/json" && payload === null ? "null" : (packet(payload, dataType) ?? undefined);
  const bytes = Buffer.byteLength(data ?? "");
  if (dataType === "application/store" || bytes > MAX_ITEM_BYTES) {
    fail("item_too_large", `${where}buffered items are at most 128KB${dataType === "application/store" ? "" : `, this one is ${bytes} bytes`}. Put large data in your own storage and buffer a reference to it.`);
  }
  return {
    packet: JSON.stringify({ data, dataType }),
    // As it is in the payload of the run, a text in JSON.
    size: data ? Buffer.byteLength(JSON.stringify(data)) : 0,
    bufferKey: o.bufferKey ?? "",
    region: o.region ?? "",
    tags: tags.filter((tag) => tag.trim()),
    isTest: o.test === true,
    idempotencyKey: o.idempotencyKey ?? null,
    idempotencyTtlMs: Math.min(milliseconds(o.idempotencyKeyTTL) || HOUR_MS, HOUR_MS),
    requestId: o.requestId ?? null,
  };
}

export default function execute({ task, isKnown, buffer, items }) {
  if (!isKnown) fail("task_not_found", `Task "${task}" not found`);
  if (!buffer) fail("not_buffered", `"${task}" isn't a buffered task. Use trigger or batchTrigger to start a run per item. If it is defined with buffer.task, deploy it again with a CLI at least as new as your SDK.`);
  const delayMs = milliseconds(buffer.maxDelay);
  if (delayMs === null || delayMs < MIN_DELAY_MS || delayMs > MAX_DELAY_MS) fail("invalid_window", `Task "${task}" has an invalid buffer maxDelay ("${buffer.maxDelay}"). Set a duration from 1s to 15m like "5s" or "10m" and deploy again.`);
  const all = items.map((item, index) => read(task, item, items.length > 1 ? `item ${index}: ` : ""));
  return { items: JSON.stringify(all), count: all.length, maxItems: buffer.maxItems, delayMs };
}
