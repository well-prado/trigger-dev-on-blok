// Who gets an event that came to an address, and as what: take_webhook (migrations/0032) does it.
import { getRandomValues } from "node:crypto";
import { prepare } from "../../runs/options/options.mjs";
import type { WebhookRoutingTarget } from "./core/config.ts";
import { evaluateFilter, parseFilter, type FilterContext } from "./engine/filter/index.ts";
import { displaySessionKeyTemplate, evaluateSessionKeyTemplate } from "./engine/session-key.ts";

export type Headers = Record<string, string>;
export type Endpoint = { id: string; declaredId: string; source: string; metadata: Record<string, unknown>; targets: WebhookRoutingTarget[] };
/** `externalId` is how the provider names the event. */
export type Event = { delivery: string; externalId: string; event: unknown; headers: Headers };
export type SessionTarget = Extract<WebhookRoutingTarget, { type: "session" }>;

const DIGITS = "0123456789abcdefghijklmnopqrstuv";

/** An id the official SDK reads: 6 bytes of time and 9 at random in base32hex, then what says 30 days, then its version. */
export function newDeliveryId(now: number): string {
  const bytes = new Uint8Array(15);
  for (let i = 5, ms = now; i >= 0; i--, ms = Math.floor(ms / 256)) bytes[i] = ms % 256;
  getRandomValues(bytes.subarray(6));
  const bits = Array.from(bytes, (byte) => byte.toString(2).padStart(8, "0")).join("");
  return `whd_${bits.replace(/.{5}/g, (five) => DIGITS[Number.parseInt(five, 2)]!)}22`;
}

export const contextOf = ({ declaredId, source }: Endpoint, { event, headers, externalId }: Event) =>
  ({ event, headers, webhook: { externalRef: "", tenantId: "", id: declaredId, source, deliveryId: externalId } });

export const endpointSaid = ({ id, declaredId, metadata }: Endpoint) => ({ id, declaredId, metadata });

/** Whether an event passes, and else what it failed. One a filter cannot be asked of passes, as in the original. */
export function passes(filter: string | null | undefined, context: FilterContext, otherwise = true): { match: boolean; reason?: string } {
  if (!filter) return { match: true };
  try {
    return evaluateFilter(parseFilter(filter), context);
  } catch {
    return { match: otherwise };
  }
}

const failed = (error: string) => ({ status: "failed", error });

/** What a session is sent, and what it starts with when there is none and this event may start one. */
function forSession(target: SessionTarget, endpoint: Endpoint, came: Event, now: number) {
  const context = contextOf(endpoint, came);
  const key = evaluateSessionKeyTemplate(target.keyTemplate, { body: came.event, webhook: context.webhook, header: came.headers });
  if (!key) return failed(`Session key resolved empty: ${displaySessionKeyTemplate(target.keyTemplate)}`);
  if (/:channels:|:(?:out|in|channels)$|\/channels(?:\/|$)/.test(key)) return failed('Invalid session key: externalId cannot contain ":channels:" or a "/channels" path segment, or end in ":channels", ":out" or ":in"');
  if (key.startsWith("session_")) return failed('Invalid session key: externalId cannot start with "session_" (reserved prefix for internal friendlyIds)');
  const about = { source: endpoint.source, headers: came.headers, deliveryId: came.delivery, externalDeliveryId: came.externalId, endpoint: endpointSaid(endpoint) };
  const payload = target.deliverAs === "message"
    ? { chatId: key, trigger: "submit-message", channelEvent: { connectorId: target.connectorId, event: came.event, ...about } }
    : { chatId: key, trigger: "action", actionSource: "webhook", action: { type: target.actionType, event: came.event, ...about } };
  const session = { key, task: target.taskIdentifier, message: { kind: "message", payload } };
  if (!passes(target.startOn, context).match) return { session };
  const { basePayload = {}, ...template } = (target.triggerConfigTemplate ?? {}) as { basePayload?: object; queue?: string };
  const invalid = "Invalid triggerConfigTemplate on the webhook routing target:";
  if (typeof basePayload !== "object" || basePayload === null || Array.isArray(basePayload)) return failed(`${invalid} basePayload must be an object`);
  try {
    const { payload: _, payloadType: _type, ...options } = prepare({ options: { ...template, metadata: undefined, queue: template.queue && { name: template.queue } } }, now);
    const config = { ...template, basePayload: { messages: [], trigger: "preload", chatId: key, ...basePayload } };
    return { session: { ...session, id: `session_${Bun.randomUUIDv7("hex", now).replaceAll("-", "")}`, config, options } };
  } catch (error) {
    return failed(`${invalid} ${(error as Error).message}`);
  }
}

/** What becomes of an event at each one who listens, or at the one that is named, whatever its filter says. */
export function route(endpoint: Endpoint, came: Event, now: number, only?: string) {
  const context = contextOf(endpoint, came);
  return endpoint.targets.filter(({ id }) => only === undefined || id === only).map((target) => {
    const { id, type } = target;
    const asked = only === undefined ? passes(target.filter, context) : { match: true };
    if (!asked.match) return { id, type, status: "filtered", reason: asked.reason };
    return { id, type, ...(target.type === "task" ? { task: target.taskId } : forSession(target, endpoint, came, now)) };
  });
}

/** A text Postgres can read out of JSON: it knows no zero character. */
export const storable = (text: string) => text.replaceAll("\0", "\ufffd");
