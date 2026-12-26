import { extractAIEmbedData, extractAISpanData, extractAISummarySpanData, extractAIToolCallData } from "../../llm/lib/span.ts";
import { endedByOthers, shownEvent, shownProperties, spansOf, startOf, unflatten } from "../../traces/lib/lib.mjs";
import { printed } from "../lib/lib.mjs";

/** What a span is about besides itself: the waitpoint it waits for, the stream it writes, how its attempt started. */
function entityOf(own, properties, waitpoint, environmentId) {
  const id = own?.["$entity.id"];
  const metadata = own?.["$entity.metadata"];
  const parts = String(id ?? "").split(":");
  const streamed = (type, object) => ({ type, object: { ...object, ...(metadata ? { metadata: read(metadata) } : {}) } });
  switch (own?.["$entity.type"]) {
    case "waitpoint":
      return waitpoint ? { type: "waitpoint", object: { ...waitpoint, output: printed(waitpoint.output, waitpoint.outputType, environmentId) } } : null;
    case "attempt":
      return { type: "attempt", object: own["$metadata.warm_start"] === true || own["$warm_start"] === true ? { isWarmStart: true } : {} };
    case "realtime-stream":
      return parts[1] ? streamed("realtime-stream", { runId: parts[0], streamKey: parts[1] }) : null;
    case "input-stream":
      return parts[1] ? { type: "realtime-stream", object: { runId: parts[0], streamKey: `$trigger.input:${parts[1]}`, displayName: parts[1] } } : null;
    case "session-stream": {
      const [sessionId, channel, io] = parts.length > 2 ? parts.slice(-3) : [parts[0], "", parts[1]];
      return sessionId && ["in", "out"].includes(io) ? streamed("session-stream", { sessionId, ...(channel ? { channel } : {}), io }) : null;
    }
    case "prompt":
      return promptOf(properties?.prompt);
    default:
      return null;
  }
}
/** The prompt a span asked for. */
function promptOf(prompt) {
  if (typeof prompt?.slug !== "string" || typeof prompt.version !== "number") return null;
  const told = Object.fromEntries(["model", "template", "text", "input", "config"].filter((name) => typeof prompt[name] === "string").map((name) => [name, prompt[name]]));
  return { type: "prompt", object: { slug: prompt.slug, version: prompt.version, labels: typeof prompt.labels === "string" ? prompt.labels : "", ...told } };
}

const WHOLE_CALLS = ["ai.generateText", "ai.streamText", "ai.generateObject", "ai.streamObject"];
/** What a span of the AI SDK did: a whole call, a tool, an embedding or one answer of a model, in the order the original asks. */
function callOf(message, properties, ms, prompt) {
  const withPrompt = (type, object) => {
    const { promptSlug: slug, promptVersion: version, promptLabels: labels = "", promptInput: input } = object;
    return { type, object, ...(prompt && slug && version ? { promptVersionData: { slug, ...prompt, labels, input } } : {}) };
  };
  const whole = WHOLE_CALLS.includes(message) && extractAISummarySpanData(properties, ms);
  if (whole) return withPrompt("ai-summary", whole);
  const tool = message === "ai.toolCall" && extractAIToolCallData(properties, ms);
  if (tool) return { type: "ai-tool-call", object: tool };
  const embedded = message === "ai.embed" && extractAIEmbedData(properties, ms);
  if (embedded) return { type: "ai-embed", object: embedded };
  const answer = extractAISpanData(properties, ms);
  return answer ? withPrompt("ai-generation", answer) : null;
}
function read(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export default function execute({ spanId, environmentId, spans: rows, waitpoint, prompt, triggeredRuns }) {
  const spans = spansOf(JSON.parse(rows ?? "[]"));
  const span = spans.get(spanId);
  if (!span) throw Object.assign(new Error("Event not found."), { code: "not_found" });
  const { isPartial, isCancelled, isError, events, durationNs } = endedByOthers(span, spans);
  const properties = unflatten(shownProperties(span.properties));
  const entity = span.properties?.["$entity.type"] ? entityOf(span.properties, properties, waitpoint, environmentId) : properties ? callOf(span.message, properties, durationNs / 1e6, prompt) : null;
  return {
    span: {
      spanId, parentId: span.parentId, message: span.message, isError, isPartial, isCancelled, level: span.level, startTime: startOf(span), duration: durationNs,
      events: events.map(shownEvent), style: span.style,
      ...(properties ? { properties: JSON.stringify(properties, null, 2) } : {}),
      entity, triggeredRuns,
    },
  };
}
