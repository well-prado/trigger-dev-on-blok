import { may } from "../../tokens/lib/lib.mjs";
import { mayUse, packet, prepare } from "../../runs/options/options.mjs";

const MAX_ITEM_BYTES = 3 * 1024 * 1024;

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function check(item, runCount) {
  const { index, task, options } = item ?? {};
  const where = typeof index === "number" ? `index ${index}` : "unknown index";
  if (!Number.isInteger(index) || index < 0) fail("invalid_item", `Invalid item at ${where}: index must be a whole number, zero or more`);
  if (typeof task !== "string") fail("invalid_item", `Invalid item at ${where}: task must be a text`);
  if (options != null && (typeof options !== "object" || Array.isArray(options))) fail("invalid_item", `Invalid item at ${where}: options must be an object`);
  if (options?.externalDeploymentId?.trim?.().length > 128) fail("invalid_item", `Invalid item at ${where}: externalDeploymentId must be at most 128 characters`);
  if (index >= runCount) fail("invalid_item", `Item index ${index} exceeds batch runCount ${runCount}`);
}

/** On a line, the SDK sends a JSON payload as its text; a value sent as it is becomes its text here. */
function payloadText(payload, type) {
  if (type === "application/json" && typeof payload === "string") {
    try {
      JSON.parse(payload);
      return payload;
    } catch {}
  }
  return packet(payload, type);
}

/** What the first bytes of a line too long to keep say of its item. */
function headOf({ head, index }) {
  const task = /"task"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(head);
  return { index: Number(/"index"\s*:\s*(\d+)/.exec(head)?.[1] ?? index), task: task ? JSON.parse(task[1]) : "unknown" };
}

function read({ index, task, payload, options }, bytes, text, now) {
  const made = { index, id: `run_${Bun.randomUUIDv7().replaceAll("-", "")}`, task };
  // One bad item does not stop the others: its run is made already failed.
  const failed = (errorCode, errorMessage) => ({ ...made, ...prepare({}, now), errorCode, errorMessage });
  if (bytes) {
    const kb = (n) => (n / 1024).toFixed(1);
    return failed(
      "PAYLOAD_TOO_LARGE",
      `Batch item payload is too large (${kb(bytes)} KB). Maximum allowed size is ${kb(MAX_ITEM_BYTES)} KB. Reduce the payload size or offload large data to external storage.`,
    );
  }
  try {
    const run = prepare({ options }, now);
    return { ...made, ...run, payload: text(payload, run.payloadType) };
  } catch (err) {
    if (!["too_many_tags", "delay_too_far", "invalid_debounce", "invalid_metadata", "invalid_limit"].includes(err.code)) throw err;
    return failed("BATCH_ITEM_COULD_NOT_TRIGGER", err.message);
  }
}

export default function execute({ lines, items, runCount, parentRunId, environmentId, task, scopes = [] }, ctx) {
  const now = ctx.now ?? Date.now();
  const listed = items
    ? items.map((item, index) => ({ item: { ...item, index, ...(task ? { task } : { options: { ...item.options, parentRunId } }) } }))
    : lines.map((line) => ({ item: line.error ? headOf(line) : line.value, bytes: line.error && line.bytes }));
  if (items?.length > runCount) fail("too_many_runs", `Batch size of ${items.length} is too large. Maximum allowed batch size is ${runCount}.`);
  const found = new Map();
  for (const { item, bytes } of listed) {
    check(item, runCount);
    if (!may(scopes, "batchTrigger", `tasks:${item.task}`)) fail("not_allowed", "Unauthorized");
    if (!mayUse(item.payload, item.options, environmentId, !scopes.includes("admin"))) fail("not_allowed", "Stored payloads require an unrestricted private API key or a payload this credential uploaded");
    // The first line of an index wins, as when it comes again in a later call.
    if (!found.has(item.index)) found.set(item.index, read(item, bytes, items ? packet : payloadText, now));
  }
  const sorted = [...found.values()].sort((a, b) => a.index - b.index);
  return { items: JSON.stringify(sorted), count: listed.length };
}
