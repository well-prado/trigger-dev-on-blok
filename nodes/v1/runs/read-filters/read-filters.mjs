import { MACHINES, STATUSES, seconds } from "../options/options.mjs";

const DEFAULT_PERIOD = "7d";
const DEFAULT_SIZE = 25;

function refuse(name, message) {
  throw Object.assign(new Error(`${name}: ${message}`), { code: "invalid_query" });
}

function list(query, name, known) {
  const values = query[name] ? query[name].split(",") : null;
  const wrong = known ? (values ?? []).filter((value) => !known.has(value)) : [];
  if (wrong.length > 0) refuse(name, `Invalid values: ${wrong.join(", ")}`);
  return values && JSON.stringify([...new Set(values)]);
}

function date(query, name) {
  const text = query[name];
  if (!text) return null;
  const at = new Date(/^\d+$/.test(text) ? Number(text) : text);
  return Number.isNaN(at.getTime()) ? refuse(name, "Invalid date") : at.toISOString();
}

/** The dates to look in, and how the answer tells them. A period wins over dates; with neither, the last 7 days. */
function created(query, now) {
  const period = query["filter[createdAt][period]"];
  const since = (text) => new Date(now - (seconds(text) ?? seconds(DEFAULT_PERIOD)) * 1000).toISOString();
  const from = date(query, "filter[createdAt][from]");
  const to = date(query, "filter[createdAt][to]");
  if (period) return { from: since(period), to: null, applied: { period, isDefault: false } };
  if (from || to) return { from: from ?? new Date(0).toISOString(), to, applied: { ...(from && { from }), ...(to && { to }), isDefault: false } };
  return { from: since(DEFAULT_PERIOD), to: null, applied: { period: DEFAULT_PERIOD, isDefault: true } };
}

/** A cursor is "<time> <run id>" in base64; one that is not is as if none was sent. */
function cursor(text) {
  const [, at, id] = /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d+)?Z) (run_\S+)$/.exec(Buffer.from(text ?? "", "base64").toString()) ?? [];
  return { cursorId: id ?? null, cursorAt: at ?? null };
}

export default function execute({ query }, ctx) {
  const size = query["page[size]"] ? Number(query["page[size]"]) : DEFAULT_SIZE;
  if (!Number.isInteger(size) || size < 1 || size > 100) refuse("page[size]", "It must be a whole number from 1 to 100");
  const test = query["filter[isTest]"];
  if (test && test !== "true" && test !== "false") refuse("filter[isTest]", `Invalid value: ${test}`);
  const { applied, ...dates } = created(query, ctx.now ?? Date.now());
  const place = cursor(query["page[before]"] ?? query["page[after]"]);
  return {
    statuses: list(query, "filter[status]", STATUSES),
    tasks: list(query, "filter[taskIdentifier]"),
    tags: list(query, "filter[tag]"),
    queues: list(query, "filter[queue]"),
    machines: list(query, "filter[machine]", MACHINES),
    regions: list(query, "filter[region]"),
    versions: list(query, "filter[version]"),
    fingerprint: query["filter[error]"]?.replace(/^error_/, "") || null,
    environment: query["filter[env]"]?.split(",")[0] || null,
    bulkAction: query["filter[bulkAction]"] || null,
    batchId: query["filter[batch]"] || null,
    scheduleId: query["filter[schedule]"] || null,
    isTest: test ? test === "true" : null,
    ...dates,
    applied: JSON.stringify({ createdAt: applied }),
    size,
    ...place,
    backward: Boolean(query["page[before]"] && place.cursorId),
  };
}
