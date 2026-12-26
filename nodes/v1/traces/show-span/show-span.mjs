import { extractAISpanData } from "../../llm/lib/span.ts";
import { may } from "../../tokens/lib/lib.mjs";
import { endedByOthers, shownEvent, shownProperties, spansOf, startOf, unflatten } from "../lib/lib.mjs";

/** A public token sees only the runs it opens. */
const opens = (scopes) => ({ runId, taskIdentifier, tags, batchId }) =>
  [`runs:${runId}`, `tasks:${taskIdentifier}`, ...tags.map((tag) => `tags:${tag}`), ...(batchId ? [`batch:${batchId}`] : [])].some((name) => may(scopes, "read", name));

const OF_CALL = ["model", "provider", "operationName", "inputTokens", "outputTokens", "totalTokens", "cachedTokens", "reasoningTokens", "inputCost", "outputCost", "totalCost", "cachedCost", "cacheCreationCost", "tokensPerSecond", "msToFirstChunk", "durationMs", "finishReason", "responseText"];

export default function execute({ runId, spanId, spans: rows, started, scopes = [] }) {
  const spans = spansOf(JSON.parse(rows ?? "[]"));
  const span = spans.get(spanId);
  if (!span) throw Object.assign(new Error("Span not found"), { code: "not_found" });
  const { isPartial, isCancelled, isError, events, durationNs } = endedByOthers(span, spans);
  const properties = unflatten(shownProperties(span.properties));
  const call = properties && extractAISpanData(properties, durationNs / 1e6);
  const entityType = span.properties?.["$entity.type"];
  const triggeredRuns = JSON.parse(started ?? "[]").filter(opens(scopes)).map(({ tags, batchId, ...run }) => run);
  return {
    span: {
      spanId,
      parentId: span.parentId,
      runId,
      message: span.message,
      isError,
      isPartial,
      isCancelled,
      level: span.level,
      startTime: startOf(span),
      // The original divides the milliseconds once more, so what its SDK reads here is this number.
      durationMs: durationNs / 1e6 / 1e6,
      ...(properties ? { properties } : {}),
      ...(events.length ? { events: events.map(shownEvent) } : {}),
      ...(entityType ? { entityType } : {}),
      ...(call ? { ai: Object.fromEntries(OF_CALL.filter((name) => call[name] !== undefined).map((name) => [name, call[name]])) } : {}),
      ...(triggeredRuns.length ? { triggeredRuns } : {}),
    },
  };
}
