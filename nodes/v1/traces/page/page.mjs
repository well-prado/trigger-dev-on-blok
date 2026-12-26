import { spansOf, startOf } from "../lib/lib.mjs";

const shown = (span) => ({
  id: span.spanId,
  ...(span.parentId ? { parentId: span.parentId } : {}),
  runId: span.runId,
  message: span.message,
  startTime: startOf(span),
  duration: span.durationNs,
  isError: span.isError && !span.isCancelled,
  isPartial: span.isPartial,
  isCancelled: span.isCancelled,
  level: span.level,
  ...(span.attempt === null ? {} : { attemptNumber: span.attempt }),
});

export default function execute({ spans, next }) {
  const rows = JSON.parse(spans ?? "[]");
  // Rows that only add events may be on another page than their span.
  const own = spansOf(rows.filter((row) => row.kind !== "UNSPECIFIED"));
  const lost = rows.flatMap(({ spanId, events }) => (events ?? []).filter(({ name }) => name === "attempt_failed").map(({ attemptNumber, runId }) => ({ spanId, attemptNumber, runId })));
  return { page: { data: [...own.values()].map(shown), attemptFailures: lost, pagination: next ? { next: Buffer.from(JSON.stringify({ t: next.t, s: next.s })).toString("base64url") } : {} } };
}
