import { spansOf } from "../lib/lib.mjs";

export default function execute({ spans }) {
  const events = JSON.parse(spans).flatMap((row) => [...spansOf([row]).values()]).map((span) => ({
    spanId: span.spanId,
    parentId: span.parentId,
    runId: span.runId,
    idempotencyKey: null,
    message: span.message,
    style: span.style,
    startTime: span.startedNs,
    duration: span.durationNs,
    isError: span.isError,
    isPartial: span.isPartial,
    isCancelled: span.isCancelled,
    kind: span.kind,
    level: span.level,
    events: span.events,
    // The original stopped keeping the kind of environment here and always answers this.
    environmentType: "DEVELOPMENT",
    taskSlug: span.task,
    attemptNumber: span.attempt,
  }));
  return { events };
}
