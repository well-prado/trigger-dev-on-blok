import { randomBytes } from "node:crypto";
import { enrichCreatableEvent } from "../../llm/lib/enrich.ts";
import { unflatten } from "../lib/lib.mjs";

const KINDS = { 2: "SERVER", 3: "CLIENT", 4: "PRODUCER", 5: "CONSUMER" };
const LEVELS = ["TRACE", "DEBUG", "INFO", "WARN", "ERROR", "ERROR"];
// What the runner tells the server about a span, not about the work.
const INTERNAL = ["$usage", "$span", "$metadata", "$style", "$metrics.events", "$trigger", "ctx."];
const MAX_VALUE = 131_072;
const MAX_MESSAGE = 4_096;

const clean = (text) => text.replaceAll("\0", "").toWellFormed();
const cut = (text, max) => clean(text.length > max ? text.slice(0, max) : text);

function valueOf(value) {
  if (typeof value === "string") return cut(value, MAX_VALUE);
  if (Array.isArray(value)) return cut(JSON.stringify(value.map((one) => (typeof one === "object" ? null : one))), MAX_VALUE);
  return value !== null && typeof value === "object" ? undefined : value;
}

const map = (attributes, keep = () => true, name = (key) => key) =>
  Object.fromEntries(Object.entries(attributes).filter(([key]) => key && keep(key)).map(([key, value]) => [clean(name(key)), valueOf(value)]));

const filled = (object) => (Object.keys(object).length ? object : null);

/** What the span or line itself says of its run comes before what its process does. */
const about = ({ attributes, resource }, name) => attributes[`$metadata.${name}`] ?? resource[name];

function common(record) {
  const attempt = Number(about(record, "ctx.attempt.number"));
  return {
    traceId: record.traceId,
    runId: about(record, "ctx.run.id"),
    attempt: Number.isInteger(attempt) ? attempt : null,
    properties: filled(map(record.attributes, (key) => !INTERNAL.some((prefix) => key.startsWith(prefix)))),
    style: filled(map(record.attributes, (key) => key.startsWith("$style."), (key) => key.slice("$style.".length))),
  };
}

/** Only the runner's own spans: a program it runs may export here too. */
const ofRunner = ({ resource }) => resource.exec_env === "trigger" || resource.$trigger === true || (resource.$trigger === undefined && resource.exec_env === undefined);

function spanRow(span) {
  const isPartial = span.attributes["$span.partial"] === true;
  return {
    ...common(span),
    spanId: isPartial ? String(span.attributes["$span.span_id"] ?? span.spanId) : span.spanId,
    parentId: span.parentSpanId,
    kind: KINDS[span.kind] ?? "INTERNAL",
    level: "TRACE",
    message: clean(span.name),
    startedNs: span.startTimeUnixNano,
    durationNs: String(BigInt(span.endTimeUnixNano) - BigInt(span.startTimeUnixNano)),
    isPartial,
    isError: span.statusCode === 2,
    events: span.events.length ? span.events.map((event) => ({ name: clean(event.name), time: new Date(Number(event.timeUnixNano) / 1e6).toISOString(), properties: map(event.attributes) })) : null,
  };
}

function logRow(log) {
  const level = LEVELS[Math.floor((log.severityNumber - 1) / 4)] ?? "INFO";
  return {
    ...common(log),
    spanId: randomBytes(8).toString("hex"),
    parentId: log.spanId,
    kind: "INTERNAL",
    level,
    message: typeof log.body === "string" ? cut(log.body, MAX_MESSAGE) : `${log.severityText} log`,
    startedNs: log.timeUnixNano,
    durationNs: "0",
    isPartial: false,
    isError: level === "ERROR",
    events: null,
  };
}

/** A row with the looks the original gives it, what a call to a model cost, and `llm`, that call to count. */
function enriched(row) {
  const { message, style, properties, _llmMetrics: call } = enrichCreatableEvent({ message: row.message, kind: row.kind, isPartial: row.isPartial, properties: row.properties ?? undefined, style: unflatten(row.style) });
  return { ...row, message: cut(message, MAX_MESSAGE), style: filled(style), properties: properties ?? null, ...(call ? { llm: lineOf(call) } : {}) };
}
/** A row of trigger_dev.llm_metrics_v1, but for whose it is. */
const lineOf = (call) => Object.fromEntries(Object.entries(call).map(([key, value]) => [key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`), value]));

const known = (record) => record.traceId && record.spanId && typeof about(record, "ctx.run.id") === "string";

export default function execute({ spans = [], logs = [] }) {
  const rows = [
    ...spans.filter((span) => known(span) && ofRunner(span)).map(spanRow).map(enriched),
    ...logs.filter((log) => known(log) && log.resource.$trigger === true).map(logRow).map((row) => ({ ...enriched({ ...row, kind: "LOG" }), kind: row.kind })),
  ];
  // The end of a span often comes with its beginning, which then says nothing more.
  const ended = new Set(rows.filter((row) => !row.isPartial).map((row) => row.spanId));
  const kept = rows.filter((row) => !row.isPartial || !ended.has(row.spanId));
  return { rows: JSON.stringify(kept), count: kept.length };
}
