import { endedByOthers, shownProperties, spansOf, startOf } from "../lib/lib.mjs";

function node(span, spans) {
  const { isPartial, isCancelled, isError, events, durationNs } = endedByOthers(span, spans);
  const properties = shownProperties(span.properties);
  return {
    id: span.spanId,
    ...(span.parentId ? { parentId: span.parentId } : {}),
    runId: span.runId,
    data: {
      message: span.message,
      ...(span.task ? { taskSlug: span.task } : {}),
      events: events.filter((event) => !event.name.startsWith("trigger.dev")),
      startTime: startOf(span),
      duration: durationNs / 1e6,
      isError,
      isPartial,
      isCancelled,
      level: span.level,
      ...(properties ? { properties } : {}),
    },
    children: [],
  };
}

export default function execute({ traceId, spanId, spans: rows }) {
  const spans = spansOf(JSON.parse(rows ?? "[]"));
  const nodes = new Map([...spans.values()].map((span) => [span.spanId, node(span, spans)]));
  for (const one of nodes.values()) if (one.parentId !== one.id) nodes.get(one.parentId)?.children.push(one);
  const rootSpan = nodes.get(spanId);
  if (!rootSpan) throw Object.assign(new Error("Trace not found"), { code: "not_found" });
  return { trace: { traceId, rootSpan } };
}
