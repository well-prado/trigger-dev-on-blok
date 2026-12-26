// The rows of a trace, as span_message gives them, read into spans. The numbers and shapes are those of Trigger.dev's API.
const MAX_DEPTH = 128;
const MAX_ARRAY_HOLES = 1024;
const CALLBACK_URL = /\/api\/v1\/waitpoints\/tokens\/[^/\s"]+\/callback\/[^/\s"]+/;

const ms = (iso) => new Date(iso).getTime();
/** From a start in nanoseconds, with their fraction, to a time in milliseconds. */
const sinceStart = (row, iso) => ms(iso) * 1e6 - Number(row.startedNs);
export const startOf = (row) => new Date(Number(row.startedNs) / 1e6).toISOString();

const segment = (text) => {
  const index = /^\[(\d+)\]$/.exec(text)?.[1];
  if (index !== undefined) return Number(index);
  return text.startsWith("[") && text.endsWith("]") ? text.slice(1, -1) : text;
};
const valueOf = (value) => (value === "$@null((" ? null : value === "$@circular((" ? "[Circular Reference]" : value);

/** `{ "a.b": 1, "c.[0]": 2 }` as `{ a: { b: 1 }, c: [2] }`. Undefined when there is nothing. */
export function unflatten(flat) {
  const entries = Object.entries(flat ?? {});
  if (!entries.length) return undefined;
  if (entries.length === 1 && entries[0][0] === "") return valueOf(entries[0][1]);
  const root = Object.create(null);
  for (const [key, value] of entries) {
    // An index far past what was sent is a name, or a small key would make a huge list.
    const path = key.split(".").map(segment).map((part) => (typeof part === "number" && part > entries.length + MAX_ARRAY_HOLES ? String(part) : part));
    if (path.length > MAX_DEPTH || path.includes("__proto__")) continue;
    const last = path.pop();
    let at = root;
    path.forEach((part, i) => {
      const next = i + 1 < path.length ? path[i + 1] : last;
      const kept = Array.isArray(at[part]) === (typeof next === "number") && at[part] !== null && typeof at[part] === "object";
      if (!kept) at[part] = typeof next === "number" ? [] : {};
      at = at[part];
    });
    at[last] = valueOf(value);
  }
  const names = Object.keys(root);
  if (names.length && entries.every(([key]) => typeof segment(key.split(".")[0]) === "number")) return Object.assign([], root);
  return names.length ? { ...root } : {};
}

/** What a person may see of the attributes of a span: the names with $ and of the run's context are the runner's own. */
export function shownProperties(properties) {
  const shown = Object.entries(properties ?? {}).filter(([key, value]) => !key.startsWith("$") && !key.startsWith("ctx.") && !CALLBACK_URL.test(typeof value === "string" ? value : ""));
  return shown.length ? Object.fromEntries(shown) : undefined;
}

function causes(list, stacks) {
  return (list ?? []).map((cause) => {
    if (stacks && cause.stackTrace) return `\n\nCaused by: ${cause.stackTrace}`;
    const label = [cause.name, cause.message].filter(Boolean).join(": ");
    return label && `\nCaused by: ${label}`;
  }).join("");
}

/** The error of a run as the exception of a span. */
export function exceptionOf(error) {
  switch (error?.type) {
    case "BUILT_IN_ERROR":
      return { type: error.name, message: `${error.message}${causes(error.causes)}`, stacktrace: `${error.stackTrace}${causes(error.causes, true)}` };
    case "INTERNAL_ERROR":
      return { type: "Internal error", message: [error.code, error.message].filter(Boolean).join(": "), stacktrace: error.stackTrace };
    default:
      return { type: "Error", message: error?.raw };
  }
}

/** The events of a row; the span of a run has the one that ended it. */
function eventsOf({ ending, events }) {
  if (ending?.status === "CANCELED") return [{ name: "cancellation", time: ending.time, properties: { reason: ending.error?.raw } }];
  if (ending?.status === "EXPIRED") return [{ name: "exception", time: ending.time, properties: { exception: { message: ending.error?.raw } } }];
  if (ending) return [{ name: "exception", time: ending.time, properties: { exception: exceptionOf(ending.error) } }];
  return (events ?? []).map(({ error, attemptNumber, runId, ...event }) =>
    event.name === "attempt_failed" && error
      ? { ...event, properties: { exception: exceptionOf(error), attemptNumber, runId } }
      : { ...event, properties: unflatten(event.properties) });
}

const read = (row) => ({ ...row, events: eventsOf(row), style: unflatten(row.style) ?? {} });

/** One span for each id, in the order given. The end of a span replaces its first, partial row and keeps what that said of its style. */
export function spansOf(rows) {
  const spans = new Map();
  for (const row of rows.map(read)) {
    const first = spans.get(row.spanId);
    const events = [...(first?.events ?? []), ...row.events];
    if (!first) spans.set(row.spanId, row);
    else if (row.kind === "UNSPECIFIED") spans.set(row.spanId, { ...first, events });
    else if (row.isCancelled || !row.isPartial) {
      spans.set(row.spanId, { ...row, style: { ...first.style, ...row.style }, properties: Object.keys(row.properties ?? {}).length ? row.properties : first.properties, events });
    }
  }
  return spans;
}

function above(span, spans, wanted) {
  const seen = new Set([span.spanId]);
  for (let at = spans.get(span.parentId); at && !seen.has(at.spanId); at = spans.get(at.parentId)) {
    const found = wanted(at);
    if (found) return found;
    seen.add(at.spanId);
  }
}

/** A span as it is shown. One still open ends with the cancellation, or the lost attempt, of a span above it. */
export function endedByOthers(span, spans) {
  const { isPartial, isCancelled, durationNs, events } = span;
  if (isPartial && span.level === "TRACE") {
    const canceled = above(span, spans, (at) => at.isCancelled && at);
    if (canceled) {
      const at = canceled.events.find((event) => event.name === "cancellation");
      return { isPartial: false, isCancelled: true, isError: false, events, durationNs: at ? sinceStart(span, at.time) : durationNs };
    }
    const lost = above(span, spans, (at) => at.events.find((event) => event.name === "attempt_failed" && event.properties.attemptNumber === span.attempt));
    if (lost) {
      const exception = { name: "exception", time: lost.time, properties: { exception: lost.properties.exception } };
      return { isPartial: false, isCancelled: false, isError: true, events: [exception, ...events], durationNs: sinceStart(span, lost.time) };
    }
  }
  return { isPartial, isCancelled, isError: span.isError && !isCancelled, events, durationNs };
}

// The frames of the runner, which say nothing of the task's own code.
const RUNNER_FRAMES = /ConsoleInterceptor|TriggerTracer|TaskExecutor|EXECUTE_TASK_RUN|@trigger.dev\/core|packages\/core\/src\/v3|safeJsonProcess|__entryPoint.ts|ZodIpc|startActiveSpan|processTicksAndRejections/;

/** An event as a person reads it: an error with only the frames of the task's own code. */
export function shownEvent(event) {
  const exception = event.name === "exception" && event.properties?.exception;
  if (!exception?.stacktrace) return event;
  const stacktrace = exception.stacktrace.split("\n").slice(1).filter((line) => line && !RUNNER_FRAMES.test(line)).map((line) => line.trim()).join("\n");
  return { ...event, properties: { exception: { ...exception, stacktrace } } };
}
