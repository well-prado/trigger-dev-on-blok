// An event that came, as a person reads it or sends it again: what the original's delivery page and replay-source.ts do.
import type { WebhookVerifierArtifact } from "../lib/core/config.ts";

type Input = { event?: string | null; headers?: Record<string, unknown> | null; verifier?: WebhookVerifierArtifact | null; most?: number | null };

const OF_THE_WAY = new Set(["content-type", "content-length", "host", "accept", "accept-encoding", "accept-language", "user-agent", "connection", "cache-control", "pragma", "origin", "referer", "x-trigger-test"]);

/** The headers that hold a signature or its time. */
function signatures(verifier: WebhookVerifierArtifact | null | undefined): Set<string> {
  if (!verifier || !("config" in verifier)) return new Set();
  const { config } = verifier;
  if (config.scheme !== "hmac" && config.scheme !== "asymmetric") return new Set();
  const more = config.scheme === "hmac" ? (config.additionalSignatureHeaders ?? []) : [];
  const time = config.timestamp?.source.from === "header" ? [config.timestamp.source.name, ...(config.timestamp.source.fallback ?? [])] : [];
  return new Set([config.signatureHeader, ...more, ...time].map((name) => name.toLowerCase()));
}

export default function execute({ event, headers, verifier, most }: Input) {
  const read = event == null ? null : JSON.parse(event);
  const whole = read === null ? null : JSON.stringify(read, null, 2);
  const signed = signatures(verifier);
  const isCut = whole !== null && most != null && whole.length > most;
  return {
    json: isCut ? whole.slice(0, most) : whole, bytes: whole === null ? 0 : Buffer.byteLength(whole), isCut,
    headers: Object.fromEntries(Object.entries(headers ?? {}).filter(([name, value]) => {
      const lower = name.toLowerCase();
      return typeof value === "string" && !lower.startsWith("sec-") && !OF_THE_WAY.has(lower) && !signed.has(lower);
    })),
  };
}
