// Sends spans and logs by hand, as the exporter of a run does.
import { expect } from "bun:test";
import { account } from "./target.ts";
import { must, type startWorker } from "./worker.ts";

const { url } = account();
export const hex = (bytes: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("hex");
const attributes = (values: object) =>
  Object.entries(values).map(([key, value]) => ({ key, value: typeof value === "number" ? { intValue: value } : typeof value === "boolean" ? { boolValue: value } : { stringValue: value } }));

type Worker = Awaited<ReturnType<typeof startWorker>>;
type Span = { id: string; parent: string; name: string; kind?: number; ms?: number; attributes?: object; events?: { name: string; properties: object; after?: number }[]; failed?: boolean; partial?: boolean };

export const post = (signal: string, body: object) =>
  fetch(new URL(`/otel/v1/${signal}`, url), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Sends as the exporter of one run does. */
export async function exporter(w: Worker, id: string, sent?: { trace: string; span: string }) {
  const taken = await w.take(id);
  const { snapshot, execution } = await must(w.start(id, taken.snapshot.friendlyId));
  const { traceContext } = (taken as any).run;
  const [, trace, root] = (traceContext.traceparent as string).split("-") as [string, string, string];
  const at = BigInt(Date.now()) * 1_000_000n;
  let logs = 0n;
  const resource = { attributes: attributes({ $trigger: true, "service.name": "trigger.dev" }) };
  const context = {
    "$metadata.ctx.run.id": id, "$metadata.ctx.task.id": "a", "$metadata.ctx.attempt.number": execution.attempt.number, "$metadata.ctx.environment.id": execution.environment.id,
    "$metadata.ctx.organization.id": execution.organization.id, "$metadata.ctx.project.id": execution.project.id,
  };
  return {
    trace, root, snapshot: snapshot.friendlyId as string, traceparent: (span: string) => `00-${trace}-${span}-01`,
    async spans(...spans: Span[]) {
      const res = await post("traces", { resourceSpans: [{ resource, scopeSpans: [{ scope: { name: "trigger-dev" }, spans: spans.map((one) => ({
        traceId: trace, spanId: one.partial ? hex(8) : one.id, parentSpanId: one.parent, name: one.name, kind: one.kind ?? 1, startTimeUnixNano: String(at), endTimeUnixNano: String(at + BigInt(one.partial ? 0 : (one.ms ?? 5)) * 1_000_000n),
        attributes: attributes({ ...context, ...one.attributes, ...(one.partial ? { "$span.partial": true, "$span.span_id": one.id } : {}) }),
        events: (one.events ?? []).map((event) => ({ name: event.name, timeUnixNano: String(at + BigInt(event.after ?? 0) * 1_000_000n), attributes: attributes(event.properties) })), status: { code: one.failed ? 2 : 1 },
      })) }] }] });
      expect(res.status).toBe(200);
    },
    async log(span: string, body: string, severity: number, values: object = {}) {
      logs += 1n;
      const res = await post("logs", { resourceLogs: [{ resource, scopeLogs: [{ scope: { name: "trigger-dev" }, logRecords: [
        { traceId: trace, spanId: span, timeUnixNano: String(at + logs * 1_000_000n), severityNumber: severity, severityText: "X", body: { stringValue: body }, attributes: attributes({ ...context, ...values }) }] }] }] });
      expect(res.status).toBe(200);
    },
  };
}
