// Reads what a run wants to wait for at an address, and says what is wrong with it.
import { seconds } from "../../runs/options/options.mjs";
import { parseFilter } from "../lib/engine/filter/index.ts";
import { URL_SHAPE, validateMatch, waiterShape, type WaiterMatchValue } from "../lib/engine/waiters/match.ts";
import { storable } from "../lib/events.ts";

type Input = { asked: { match?: Record<string, WaiterMatchValue>; filter?: string; timeout?: string; tags?: string | string[]; idempotencyKey?: string; idempotencyKeyTTL?: string; endpoint?: { tenantId?: string; externalRef?: string } } };

const DAY = 86_400_000;
const refusal = (error: string, code = "invalid_request", more = {}) => ({ error, code, ...more });

/** A date to come or a duration, in milliseconds. */
function readTime(text: string, now: number): number | null {
  const at = new Date(text).getTime();
  if (!Number.isNaN(at)) return at > now ? at : null;
  const lasts = seconds(text);
  const end = lasts === null ? Number.NaN : now + lasts * 1000;
  return Number.isNaN(new Date(end).getTime()) ? null : end;
}

function problemOf({ match, filter }: Input["asked"], tags: string[], until: number, now: number) {
  const wrong = validateMatch(match, 5);
  if (wrong) return refusal(wrong);
  if (tags.length > 10) return refusal("a waiter can have at most 10 tags");
  if (filter) {
    try {
      parseFilter(filter);
    } catch (error) {
      return refusal((error as Error).message, "webhook_filter_invalid");
    }
  }
  if (until <= now) return refusal("the timeout must be in the future");
  if (until - now > 90 * DAY) return refusal("the timeout is longer than the 90 day maximum", "webhook_waiter_limit", { reason: "timeout_too_long" });
  return undefined;
}

export default function execute({ asked }: Input, ctx: any) {
  const now = ctx.now ?? Date.now();
  if (asked.endpoint?.tenantId || asked.endpoint?.externalRef) return { asked: JSON.stringify({ refusedFirst: refusal("Waiting on a dynamic endpoint instance is not supported yet") }) };
  const until = asked.timeout ? readTime(asked.timeout, now) : now + DAY;
  if (until === null) return { asked: JSON.stringify({ refusedFirst: refusal(`Invalid timeout "${asked.timeout}": use a duration like "1h" or an ISO date`) }) };
  const tags = [asked.tags ?? []].flat();
  const refused = problemOf(asked, tags, until, now);
  if (refused) return { asked: JSON.stringify({ refused }) };
  const { paths, shape, values } = waiterShape(asked.match);
  const keyEnds = asked.idempotencyKeyTTL ? readTime(asked.idempotencyKeyTTL, now) : null;
  return {
    asked: JSON.stringify({
      paths: paths.map(storable), shape: shape === URL_SHAPE ? "url" : shape, wanted: values, filter: asked.filter ? storable(asked.filter) : undefined, tags: tags.map(storable), expiresAt: new Date(until).toISOString(),
      match: asked.match, idempotencyKey: asked.idempotencyKey ? storable(asked.idempotencyKey) : undefined, idempotencyExpiresAt: keyEnds === null ? undefined : new Date(keyEnds).toISOString(),
    }),
  };
}
