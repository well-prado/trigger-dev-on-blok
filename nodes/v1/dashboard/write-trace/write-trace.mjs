// A trace as a file to read or to give to a program: a line a span, as Trigger.dev 4.9.10 writes it (Apache-2.0, see NOTICE:
// apps/webapp/app/v3/eventRepository/traceExport.server.ts).
import { shownProperties, startOf } from "../../traces/lib/lib.mjs";

const UNITS = [["day", 86_400_000], ["hour", 3_600_000], ["minute", 60_000], ["second", 1000]];
const counted = (count, unit) => `${count} ${unit}${count === 1 ? "" : "s"}`;
const tenths = (number) => Math.floor(number * 10) / 10;

/** "1 minute, 3.5 seconds": the two largest units, and only the smallest one in tenths. */
function durationText(ms) {
  if (ms < 1000) return counted(tenths(ms), "millisecond");
  let rest = ms;
  const parts = UNITS.map(([unit, size]) => {
    const count = unit === "second" ? tenths(rest / size) : Math.floor(rest / size);
    rest -= count * size;
    return [count, unit];
  }).filter(([count]) => count > 0);
  return parts.slice(0, 2).map(([count, unit]) => counted(count, unit)).join(", ");
}

const FORMATS = {
  log: {
    extension: "txt",
    line: (span) => {
      const took = span.durationMs > 0 ? ` (${durationText(span.durationMs)})` : "";
      const props = span.properties ? `    props: ${JSON.stringify(span.properties)}\n` : "";
      return `${span.time} ${span.level.padEnd(5)} [${from(span)}] ${span.message}${span.failed ? " [ERROR]" : ""}${took}\n${props}`;
    },
    cut: (message) => `\n${message}\n`,
  },
  jsonl: {
    extension: "jsonl",
    line: ({ time, level, spanId, parentId, message, durationNs, failed, properties }) =>
      `${JSON.stringify({ time, level, spanId, parentSpanId: parentId || undefined, message, durationNs, isError: failed || undefined, properties })}\n`,
    cut: (message) => `${JSON.stringify({ truncated: true, message })}\n`,
  },
  markdown: {
    extension: "md",
    head: (run) => [
      "---", `run: ${run.id}`, `trace: ${run.traceId}`, `task: ${run.task}`, `url: ${run.url}`, "---", "",
      `# Trace for ${run.id}`, "", `[View in dashboard](${run.url})`, "",
      "| time | level | event | duration | span ← parent | properties |", "| --- | --- | --- | --- | --- | --- |", "",
    ].join("\n"),
    line: (span) => `| ${[
      span.time, `${span.level}${span.failed ? " ❌" : ""}`, cell(span.message), span.durationMs > 0 ? durationText(span.durationMs) : "—",
      `\`${from(span)}\``, span.properties ? `\`${cell(JSON.stringify(span.properties))}\`` : "—",
    ].join(" | ")} |\n`,
    cut: (message) => `\n${message}\n`,
  },
};
const from = (span) => (span.parentId ? `${span.spanId} ← ${span.parentId}` : span.spanId);
const cell = (text) => text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

export default function execute({ run, spans, most, format }) {
  const { extension, head, line, cut } = Object.hasOwn(FORMATS, format ?? "") ? FORMATS[format] : FORMATS.log;
  // The first mark of a span says nothing its end does not, and the notes on a span are no line of their own.
  const rows = JSON.parse(spans ?? "[]").filter((row) => !row.isPartial && row.kind !== "UNSPECIFIED");
  const lines = rows.slice(0, most).map((row) => line({
    ...row,
    time: startOf(row),
    durationMs: row.durationNs / 1e6,
    failed: row.isError || row.isCancelled,
    properties: shownProperties(row.properties),
  }));
  const text = (head?.(run) ?? "") + lines.join("") + (rows.length > most ? cut(`Truncated: this export stops at ${most} events.`) : "");
  return {
    $http: {
      status: 200,
      headers: { "content-type": "application/octet-stream", "content-disposition": `attachment; filename="${run.id}.${extension}"` },
      rawText: text,
    },
  };
}
