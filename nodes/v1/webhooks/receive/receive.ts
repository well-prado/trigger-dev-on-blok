// What comes to an address: signed by its provider or not, a question of whose address it is, or an event and who gets it.
import { createHash, timingSafeEqual } from "node:crypto";
import type { WebhookVerifierArtifact } from "../lib/core/config.ts";
import { walkPath } from "../lib/engine/session-key.ts";
import { deriveIdempotencyKey, parseEventBody } from "../lib/engine/verification/derive.ts";
import { verifyWithSecrets } from "../lib/engine/verification/index.ts";
import { eventValues, valuesHash } from "../lib/engine/waiters/match.ts";
import { contextOf, endpointSaid, newDeliveryId, passes, route, storable, type Endpoint, type Headers } from "../lib/events.ts";

type Known = Endpoint & { isActive: boolean; verifier: WebhookVerifierArtifact; shapes: { shape: string; paths: string[] }[]; waiter: { id: string; signature: string } | null };
type Input = { endpoint: Known | null; secrets: { plaintext: string }[]; headers: Record<string, string | string[]>; query: Record<string, unknown>; path: string; rawBody: string; waiter?: string | null; isSimulated?: boolean };

const NEVER_KEPT = new Set(["authorization", "proxy-authorization", "cookie", "set-cookie"]);
const HEADER_BYTES = 4096;
const MOST_CAPTURED = { body: 4096, secret: 512 };

const said = (status: number, body: string, type = "application/json") => ({ answer: { status, type, body } });
const refused = (status: number, error: string) => said(status, JSON.stringify({ error }));
const notFound = () => refused(404, "Not found");
const isSame = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** The headers a delivery keeps: none that is a secret, and the small ones first when there are too many. */
function keptHeaders(headers: Headers, verifier: WebhookVerifierArtifact, wanted: Set<string>): Headers {
  const secret = "config" in verifier && verifier.config.scheme === "shared-secret" && verifier.config.placement === "header" ? verifier.config.fieldName.toLowerCase() : null;
  const all = Object.entries(headers).filter(([name]) => !NEVER_KEPT.has(name) && name !== secret);
  let bytes = 0;
  const kept = new Set(all.filter(([name]) => wanted.has(name)).map(([name]) => name));
  for (const [name, value] of all.filter(([name]) => !wanted.has(name)).toSorted((a, b) => a[0].length + a[1].length - b[0].length - b[1].length)) {
    const size = name.length + value.length + 4;
    if (bytes + size > HEADER_BYTES) continue;
    bytes += size;
    kept.add(name);
  }
  return Object.fromEntries(all.filter(([name]) => kept.has(name)));
}

/** What a person sends from the dashboard as if its provider had signed it. */
function simulated(verifier: WebhookVerifierArtifact, body: Buffer, headers: Headers) {
  const { parsedEvent, error } = parseEventBody(body, { headers });
  if (error || parsedEvent === undefined) return { ok: false as const, error: error ?? "body is not valid JSON" };
  const idempotencyField = "config" in verifier ? verifier.config.idempotencyField : undefined;
  return { ok: true as const, parsedEvent, idempotencyKey: deriveIdempotencyKey({ idempotencyField, headers, rawBytes: body, timestampValue: "", signatureValue: "simulate" }) };
}

/** The secret in the first request of a provider that sends it unsigned. */
function capturedSecret(verifier: WebhookVerifierArtifact, body: Buffer): string | null {
  const capture = "secretCapture" in verifier ? verifier.secretCapture : undefined;
  if (!capture || body.length > MOST_CAPTURED.body) return null;
  try {
    const secret = walkPath(JSON.parse(body.toString()), capture.bodyPath);
    return typeof secret === "string" && secret.length > 0 && secret.length <= MOST_CAPTURED.secret ? secret : null;
  } catch {
    return null;
  }
}

/** The filters, among those of the runs that wait for these values, that let the event through. */
async function passing(endpoint: Known, wanted: { shape: string; wanted: string }[], waiter: string | null, context: ReturnType<typeof contextOf>, ctx: any): Promise<string[]> {
  if (!waiter && wanted.length === 0) return [];
  const { rows } = await ctx.sql(
    "SELECT DISTINCT filter FROM webhook_waiters w WHERE endpoint_id = $1 AND ended_at IS NULL AND expires_at > now() AND filter IS NOT NULL AND CASE WHEN CAST($2 AS text) IS NOT NULL THEN id = $2 ELSE EXISTS (SELECT FROM json_to_recordset(CAST($3 AS json)) AS k (shape text, wanted text) WHERE k.shape = w.shape AND k.wanted = w.wanted) END",
    [endpoint.id, waiter, JSON.stringify(wanted)],
  );
  return rows.map(({ filter }: { filter: string }) => filter).filter((filter: string) => passes(filter, context, false).match);
}

async function read({ endpoint, secrets, headers: sent, query, path, rawBody, waiter, isSimulated }: Input, ctx: any) {
  if (!endpoint) return notFound();
  if (waiter && !(endpoint.waiter && isSame(waiter, `${endpoint.waiter.id}.${endpoint.waiter.signature}`))) return notFound();
  if (!endpoint.isActive) return notFound();
  const { verifier } = endpoint;
  const contract = "response" in verifier ? verifier.response : undefined;
  const wrong = refused(contract?.rejectedStatus ?? 400, "Bad request");
  const body = Buffer.from(rawBody, "base64");
  const [current, ...previous] = secrets.map(({ plaintext }) => plaintext);
  if (!current && !isSimulated) {
    const secret = waiter ? null : capturedSecret(verifier, body);
    return secret ? { ...wrong, secret } : { ...wrong, problem: "no_secret" };
  }

  const headers: Headers = Object.fromEntries(Object.entries(sent).map(([name, value]) => [name.toLowerCase(), Array.isArray(value) ? value.join(", ") : value]));
  // BLOK gives the query read, not as it was written.
  const url = `${path}${Object.keys(query).length > 0 ? `?${new URLSearchParams(Object.entries(query).flatMap(([name, value]) => [value].flat().map((one) => [name, String(one)])))}` : ""}`;
  const verdict = isSimulated ? simulated(verifier, body, headers) : verifyWithSecrets(verifier, { rawBytes: body, headers, url }, [current!, ...previous]);
  if (!verdict.ok) return { ...wrong, problem: verdict.error ?? "Signature verification failed. No delivery was recorded." };
  const event = verdict.parsedEvent as unknown;
  const handshake = !waiter && !isSimulated && "handshake" in verifier ? verifier.handshake : undefined;
  if (handshake && String(walkPath(event, handshake.matchPath) ?? "") === handshake.matchValue) {
    const status = handshake.respondStatus ?? 200;
    return said(status, status !== 204 && handshake.respondPath ? String(walkPath(event, handshake.respondPath) ?? "") : "", "text/plain");
  }

  const now = ctx.now ?? Date.now();
  const id = newDeliveryId(now);
  const kept = keptHeaders(headers, verifier, new Set(endpoint.shapes.flatMap(({ paths }) => paths.filter((one) => one.startsWith("header.")).map((one) => one.slice(7).toLowerCase()))));
  const came = { delivery: id, externalId: storable(verdict.idempotencyKey), event: event ?? null, headers: kept };
  const context = contextOf(endpoint, came);
  const own = waiter ? endpoint.waiter!.id : null;
  const wanted = own ? [] : endpoint.shapes.flatMap(({ shape, paths }) => {
    const values = eventValues(paths, { body: event, webhook: context.webhook, header: kept });
    return values ? [{ shape, wanted: valuesHash(paths, values) }] : [];
  });
  return {
    id, key: came.externalId, externalId: came.externalId, gate: own ? `w:${own}:${came.externalId}` : came.externalId, isTest: Boolean(headers["x-trigger-test"]),
    event: came.event, headers: kept, bodyHash: createHash("sha256").update(body).digest("hex"), endpoint: endpointSaid(endpoint),
    targets: own ? [] : route(endpoint, came, now), hadWaiters: endpoint.shapes.length > 0, wanted, passing: await passing(endpoint, wanted, own, context, ctx), ...(own && { waiter: own }),
    status: contract?.acceptedStatus ?? 200, accepted: contract?.acceptedStatus === 204 ? "nothing" : contract?.acceptedBody === "empty" ? "empty" : "delivery",
  };
}

export default async function execute(input: Input, ctx: any) {
  const { secret, problem, ...came } = (await read(input, ctx)) as { secret?: string; problem?: string };
  return { came: JSON.stringify(came), captured: secret ? [secret] : [], problem: problem ?? null };
}
