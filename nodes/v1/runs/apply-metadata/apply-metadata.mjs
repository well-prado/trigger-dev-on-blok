import { isDeepStrictEqual } from "node:util";
import { JSONHeroPath } from "@jsonhero/path";

const MAX_BYTES = 256 * 1024;
const DANGEROUS = new Set(["__proto__", "constructor", "prototype"]);

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

/** Reads and writes one key, which is a name or a path like $.a.b. */
function place(key, holder) {
  if (key.split(/[.\\[\]'"]+/).some((part) => DANGEROUS.has(part))) return null;
  if (!key.startsWith("$.")) return { read: () => holder.value[key], write: (value) => (holder.value[key] = value) };
  if (key.replaceAll(".", "") === "$") return null;
  return { read: () => new JSONHeroPath(key).first(holder.value), write: (value) => new JSONHeroPath(key).set(holder.value, value) };
}

/** Applies one change; false when it does not fit what is there. */
function apply({ type, key, value }, holder) {
  if (type === "update") {
    holder.value = value;
    return true;
  }
  const at = typeof key === "string" ? place(key, holder) : null;
  if (!at) return false;
  const now = type === "set" || type === "delete" ? undefined : at.read();
  switch (type) {
    case "set":
      at.write(value);
      return true;
    case "delete":
      return delete holder.value[key];
    case "increment":
      at.write((typeof now === "number" ? now : 0) + value);
      return true;
    case "append":
      at.write(now === undefined ? [value] : [...(Array.isArray(now) ? now : [now]), value]);
      return true;
    case "remove":
      if (!Array.isArray(now)) return false;
      at.write(now.filter((item) => !isDeepStrictEqual(item, value)));
      return true;
    default:
      return false;
  }
}

const COMPONENTS = /(?:[^.\\]|\\.)+/g;

/** What is wrong with a change asked for by a call; null when it can be tried. */
function wrong(change) {
  const { type, key, value } = change;
  if (type === "update") return value && typeof value === "object" && !Array.isArray(value) ? null : "value must be an object";
  if (typeof key !== "string") return "key must be a text";
  if (key.startsWith("$.")) {
    const parts = key.match(COMPONENTS) ?? [];
    if (parts.length < 2) return "A JSON path key must name a segment below $";
    if (parts.some((part) => /^\[[0-9]*:-?[0-9]*\]$/.test(part))) return "A JSON path key may not use slice components";
  }
  const names = key.split(/[.[\]'"\\]+/);
  if (!key.startsWith("$.") && names.length === 1 ? key === "__proto__" : names.some((part) => DANGEROUS.has(part))) return "Metadata key may not reference __proto__, constructor, or prototype";
  if (type === "increment" && typeof value !== "number") return "value must be a number";
  return ["set", "append", "remove"].includes(type) && value === undefined ? "value is missing" : null;
}

function read({ metadata, metadataType }) {
  if (metadata === null) return {};
  const value = JSON.parse(metadata);
  return metadataType === "application/super+json" ? (value.json ?? {}) : value;
}

/** What a worker sends with the end of an attempt, as text; one it cannot read changes nothing. */
function parse(flushed, type) {
  try {
    const value = JSON.parse(flushed);
    return (type === "application/super+json" ? value.json : value) ?? {};
  } catch {
    return {};
  }
}

export default function execute({ runId, runs, changes, flushed, flushedType }) {
  const own = runs.find(({ id }) => id === runId);
  if (!own) fail("not_found", "Task Run not found");
  const { metadata, operations, parentOperations, rootOperations } = changes ?? parse(flushed, flushedType);
  // What a worker flushes with the end of an attempt is applied as far as it goes; a call is told what is wrong.
  for (const [name, list] of changes ? Object.entries({ operations, parentOperations, rootOperations }) : []) {
    const n = (list ?? []).findIndex(wrong);
    if (n >= 0) fail("invalid_operation", `Validation error: ${wrong(list[n])} at "${name}[${n}]"`);
  }
  const wanted = [
    [runId, metadata ? [{ type: "update", value: metadata }] : (operations ?? [])],
    [own.parentId ?? runId, parentOperations ?? []],
    [own.rootId ?? runId, rootOperations ?? []],
  ];
  const changed = [];
  let mine = {};
  for (const run of runs) {
    const holder = { value: read(run) };
    const applied = wanted.filter(([id]) => id === run.id).flatMap(([, list]) => list).filter((change) => apply(change, holder)).length;
    if (run.id === runId) mine = holder.value;
    if (applied === 0) continue;
    const text = JSON.stringify(holder.value);
    if (Buffer.byteLength(text) > MAX_BYTES) fail("metadata_too_large", `Metadata exceeds maximum size of ${MAX_BYTES} bytes`);
    changed.push({ id: run.id, metadata: text });
  }
  return { metadata: mine, changed: JSON.stringify(changed) };
}
