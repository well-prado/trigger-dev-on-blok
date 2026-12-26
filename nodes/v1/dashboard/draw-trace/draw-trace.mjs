import { endedByOthers, spansOf, startOf } from "../../traces/lib/lib.mjs";

const FINAL = ["COMPLETED_SUCCESSFULLY", "COMPLETED_WITH_ERRORS", "CANCELED", "CRASHED", "SYSTEM_FAILURE", "EXPIRED", "TIMED_OUT"];
const NAMES = { dequeue: "Dequeued", fork: "Launched", import: "Importing task file" };
const HELP = {
  dequeue: "The run was dequeued from the queue",
  fork: "The process was created to run the task",
  import: "A task file was imported",
};
const NS = 1_000_000;
const at = (time) => new Date(time).getTime();

/** The marks of an attempt before its code ran: when it was taken, launched and read. */
function marksOf(events, startedAt) {
  const marks = events
    .filter((event) => event.name.startsWith("trigger.dev/"))
    .map((event) => ({ event, name: event.properties?.event ?? event.name }))
    .filter(({ name }) => NAMES[name])
    .sort((a, b) => at(a.event.time) - at(b.event.time));
  return marks.map(({ event, name }, index) => ({
    name: NAMES[name],
    offset: (at(event.time) - startedAt) * NS,
    timestamp: event.time,
    duration: typeof event.properties.duration === "number" ? event.properties.duration : undefined,
    helpText: HELP[name],
    markerVariant: index === 0 ? "start-cap" : "dot-hollow",
    lineVariant: "light",
  }));
}

/** A run whose own span is not there yet is still one line of its trace. */
function lineOf(run) {
  return {
    spanId: run.spanId, parentId: null, runId: run.friendlyId, level: "TRACE", message: run.taskIdentifier, style: { icon: "task", variant: "primary" },
    startedNs: String(at(run.createdAt) * NS), durationNs: 0, events: [], isPartial: !FINAL.includes(run.status), isCancelled: run.status === "CANCELED",
    isError: FINAL.slice(3).includes(run.status) || run.status === "COMPLETED_WITH_ERRORS",
  };
}

/** The spans under one, each before those under it, with how deep they are. */
function underneath(root, spans) {
  const children = new Map();
  for (const span of spans.values()) {
    if (span.spanId === root.spanId || !span.parentId) continue;
    if (!children.has(span.parentId)) children.set(span.parentId, []);
    children.get(span.parentId).push(span.spanId);
  }
  const lines = [];
  const seen = new Set([root.spanId]);
  const left = [[root.spanId, 0]];
  while (left.length) {
    const [id, level] = left.pop();
    const under = (children.get(id) ?? []).filter((child) => !seen.has(child));
    under.forEach((child) => seen.add(child));
    lines.push({ span: spans.get(id), level, children: under });
    for (const child of [...under].reverse()) left.push([child, level + 1]);
  }
  return lines;
}

export default function execute({ run, isAgentRun, spans: rows, isTruncated = false }) {
  const spans = spansOf(JSON.parse(rows ?? "[]"));
  const missingAnchor = spans.size > 0 && !spans.has(run.spanId);
  if (!spans.has(run.spanId)) spans.set(run.spanId, lineOf(run));
  const root = spans.get(run.spanId);
  const startedAt = at(startOf(root));
  const linkedRunIdBySpanId = {};
  let whole = 0;
  const events = underneath(root, spans).map(({ span, level, children }) => {
    const ended = endedByOthers(span, spans);
    const start = startOf(span);
    const offset = (at(start) - startedAt) * NS;
    whole = Math.max(whole, offset + ended.durationNs);
    const style = span.style;
    if (style.icon === "task-cached") linkedRunIdBySpanId[span.spanId] = span.runId;
    return {
      id: span.spanId,
      ...(span.parentId && level ? { parentId: span.parentId } : {}),
      runId: span.runId,
      children,
      hasChildren: children.length > 0,
      level,
      data: {
        message: span.message, style, duration: ended.isPartial ? null : ended.durationNs, isError: ended.isError, isPartial: ended.isPartial, isCancelled: ended.isCancelled,
        isDebug: false, startTime: start, level: span.level, timelineEvents: marksOf(ended.events, startedAt), offset, isRoot: level === 0, isAgentRun: isAgentRun && span.runId === run.friendlyId,
      },
    };
  });
  const [first] = events;
  return {
    trace: {
      rootSpanStatus: first.data.isError ? "failed" : first.data.isPartial ? "executing" : "completed",
      events,
      duration: Math.max(whole, NS),
      rootStartedAt: first.data.startTime,
      startedAt: run.startedAt,
      ...(run.startedAt ? { queuedDuration: (at(run.startedAt) - at(run.createdAt)) * NS } : {}),
      linkedRunIdBySpanId,
      isTruncated: isTruncated || missingAnchor,
      missingAnchor,
    },
  };
}
