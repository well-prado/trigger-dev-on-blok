// What the test page of a task starts with. After TestTaskPresenter of Trigger.dev 4.9.10 (Apache-2.0, see NOTICE).
import { printed } from "../lib/lib.mjs";

const LONGEST = 16_384;
const FORMATS = [
  ["date-time", /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)$/],
  ["date", /^\d{4}-\d\d-\d\d$/],
  ["email", /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i],
  ["uuid", /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i],
  ["uri", /^https?:\/\/\S+$/i],
];
const kindOf = (value) => (value === null ? "null" : Array.isArray(value) ? "array" : typeof value === "number" ? (Number.isInteger(value) ? "integer" : "number") : typeof value);

/** A JSON Schema that every one of the values fits. */
export function schemaOf(values) {
  const kinds = Map.groupBy(values, kindOf);
  if (kinds.has("number")) {
    kinds.set("number", [...kinds.get("number"), ...(kinds.get("integer") ?? [])]);
    kinds.delete("integer");
  }
  const schemas = [...kinds].map(([type, list]) => {
    if (type === "object") {
      const names = [...new Set(list.flatMap(Object.keys))];
      const required = names.filter((name) => list.every((value) => Object.hasOwn(value, name)));
      const properties = Object.fromEntries(names.map((name) => [name, schemaOf(list.filter((value) => Object.hasOwn(value, name)).map((value) => value[name]))]));
      return { type, properties, ...(required.length ? { required } : {}) };
    }
    if (type === "array") return { type, ...(list.flat().length ? { items: schemaOf(list.flat()) } : {}) };
    const format = type === "string" && FORMATS.find(([, looks]) => list.every((text) => looks.test(text)))?.[0];
    return { type, ...(format ? { format } : {}) };
  });
  return schemas.length > 1 ? { anyOf: schemas } : (schemas[0] ?? {});
}

/** The value of a stored packet, or undefined when it can't be read. */
function opened(data, type) {
  try {
    const value = JSON.parse(data);
    return type === "application/super+json" ? value.json : value;
  } catch {
    return undefined;
  }
}

/** The payload an address carries (`?payload=<base64url of JSON>`), as text for the editor. */
function carried(text) {
  if (typeof text !== "string" || !text || text.length > LONGEST || !/^[\w-]+$/.test(text)) return null;
  const value = opened(Buffer.from(text, "base64url").toString(), "application/json");
  return value === undefined ? null : JSON.stringify(value, null, 2);
}

/** What a scheduled run got, or null when it is no such payload. */
function scheduled(data, type) {
  const value = opened(data, type);
  if (typeof value?.scheduleId !== "string" || !value.timestamp) return null;
  return { ...value, timezone: value.timezone || "UTC", upcoming: value.upcoming ?? [] };
}

export default function execute({ found, payload, timezones }) {
  if (!found) return { page: { foundTask: false } };
  // Test items go through the buffer, so there are no options of a run to offer.
  if (found.triggerSource === "BUFFERED") {
    const { triggerSource, task, buffer, regions } = found;
    return { page: { foundTask: true, triggerSource, task, buffer, regions, prefillPayload: carried(payload) } };
  }
  const isScheduled = found.triggerSource === "SCHEDULED";
  const values = isScheduled ? [] : found.runs.map((run) => opened(run.payload, run.payloadType)).filter((value) => value !== undefined);
  const runs = found.runs
    .map((run) => ({ ...run, ...(isScheduled ? { payload: scheduled(run.payload, run.payloadType) } : { payload: printed(run.payload, run.payloadType) ?? "", metadata: printed(run.seedMetadata, run.seedMetadataType) ?? null }) }))
    .filter((run) => run.payload !== null);
  const taskRunTemplates = found.taskRunTemplates.map((template) =>
    isScheduled
      ? { ...template, scheduledTaskPayload: scheduled(template.payload, template.payloadType) }
      : { ...template, payload: printed(template.payload, template.payloadType) ?? "", metadata: printed(template.metadata, template.metadataType) ?? null },
  );
  const page = { ...found, foundTask: true, task: { ...found.task, payloadSchema: null, ...(values.length ? { inferredPayloadSchema: schemaOf(values) } : {}) }, runs, taskRunTemplates, prefillPayload: carried(payload) };
  return { page: isScheduled ? { ...page, possibleTimezones: timezones } : page };
}
