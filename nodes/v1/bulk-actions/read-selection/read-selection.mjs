import { MACHINES, STATUSES, seconds } from "../../runs/options/options.mjs";

const DEFAULT_PERIOD = "7d";
const LISTS = { status: "statuses", taskIdentifier: "tasks", version: "versions", tag: "tags", queue: "queues", machine: "machines", region: "regions" };
const WORDS = { bulkAction: "bulkAction", schedule: "schedule", batch: "batch" };
const KNOWN = { status: STATUSES, machine: MACHINES };

function refuse(message) {
  throw Object.assign(new Error(message), { code: "invalid_body" });
}

/** Whether a part of a filter says anything. */
const says = (value) => (Array.isArray(value) ? value.some(says) : typeof value === "string" ? value.trim() !== "" : value !== undefined && value !== null);

const queueName = (queue) => {
  if (typeof queue?.name !== "string" || (queue.type !== "task" && queue.type !== "custom")) refuse("filter.queue: it needs a type, task or custom, and a name");
  return queue.type === "task" ? `task/${queue.name}` : queue.name;
};

function list(filter, name) {
  const values = Array.isArray(filter[name]) ? filter[name] : [filter[name]];
  if (name === "queue") return values.map(queueName);
  const wrong = values.filter((value) => typeof value !== "string" || (KNOWN[name] && !KNOWN[name].has(value)));
  return wrong.length ? refuse(`filter.${name}: Invalid value: ${JSON.stringify(wrong[0])}`) : values;
}

function date(filter, name) {
  if (filter[name] === undefined || filter[name] === null) return null;
  const at = new Date(filter[name]);
  return Number.isNaN(at.getTime()) ? refuse(`filter.${name}: Invalid date`) : at.toISOString();
}

/** When the runs were made. A period wins over dates; with neither, the last 7 days. It ends now at the latest. */
function dates(filter, now) {
  const from = date(filter, "from");
  const to = date(filter, "to");
  const period = filter.period || (from || to ? null : DEFAULT_PERIOD);
  if (!period) return { ...(from && { from }), to: to ?? new Date(now).toISOString() };
  const length = typeof period === "string" ? seconds(period) : null;
  if (!length) refuse(`Invalid period: ${period}`);
  return { from: new Date(now - length * 1000).toISOString(), to: new Date(now).toISOString() };
}

export default function execute({ action, runIds, filter, targetRegion }, ctx) {
  if (action === "cancel" && says(targetRegion)) refuse("targetRegion: Only a replay goes to another region");
  if (Boolean(runIds) === Boolean(filter)) refuse("Exactly one of filter or runIds must be provided");
  if (runIds?.length > 500) refuse(`Too many runIds (${runIds.length}). Maximum is 500. Use a filter to select more runs.`);
  if (runIds) return { filter: JSON.stringify({ runIds: [...new Set(runIds)] }) };
  const empty = Object.keys(filter).find((name) => filter[name] === null);
  if (empty !== undefined) refuse(`filter.${empty}: Invalid value: null`);
  if (filter.isTest !== undefined && typeof filter.isTest !== "boolean") refuse("filter.isTest: Expected true or false");
  if (filter.period !== undefined && typeof filter.period !== "string") refuse("filter.period: Expected a duration as text");
  const blank = ["status", "machine", "queue"].find((name) => filter[name] === "");
  if (blank) refuse(`filter.${blank}: Invalid value: ""`);
  const wrong = Object.keys(WORDS).find((name) => filter[name] !== undefined && typeof filter[name] !== "string");
  if (wrong) refuse(`filter.${wrong}: Expected a text`);
  if (!Object.values(filter).some(says)) refuse("At least one filter must be provided");
  const read = dates(filter, ctx.now ?? Date.now());
  for (const name in LISTS) if (says(filter[name])) read[LISTS[name]] = list(filter, name);
  for (const name in WORDS) if (says(filter[name])) read[WORDS[name]] = String(filter[name]);
  if (typeof filter.isTest === "boolean") read.isTest = filter.isTest;
  return { filter: JSON.stringify(read) };
}
