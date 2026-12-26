// What a person sends to an address from the dashboard, signed as its provider signs: what send.ts of the original's dashboard does.
import type { WebhookVerifierArtifact } from "../lib/core/config.ts";
import { signWithVerifierConfig } from "../lib/engine/signing/index.ts";

type Headers = Record<string, string>;
type Input = { verifier: WebhookVerifierArtifact; secret?: string | null; body: string; headers?: Headers | null; mode?: "signed" | "unsigned" | "tampered" | "simulate" | null; url: string };

export default function execute({ verifier, secret, body, headers, mode: asked, url }: Input, ctx: any) {
  const mode = asked ?? "signed";
  const now = ctx.now ?? Date.now();
  const rawBody = new TextEncoder().encode(body);
  const said = (more: { headers?: Headers; url?: string; body?: Uint8Array; problem?: string; isNotSignable?: boolean } = {}) => ({
    headers: { "content-type": "application/json", ...(more.headers ?? headers ?? {}), "x-trigger-test": "1" }, query: Object.fromEntries(new URL(more.url ?? url).searchParams),
    rawBody: Buffer.from(more.body ?? rawBody).toString("base64"), isSimulated: mode === "simulate", problem: more.problem ?? null, isNotSignable: more.isNotSignable ?? false,
  });
  if (!("config" in verifier)) return said({ problem: "Bundle verifiers cannot be sent from the console" });
  const { config } = verifier;
  // A sample carries the time it was recorded at: it is signed as of now.
  const sign = (key: string) => signWithVerifierConfig({ config, secret: key, rawBody, url, headers: headers ?? {}, nowMs: now, refreshBodyTimestamp: true });
  if (mode === "signed") {
    // What reads it says that the address has none.
    if (!secret) return said();
    const signed = sign(secret);
    return signed.ok ? said(signed) : said({ problem: signed.error, isNotSignable: signed.notSignable });
  }
  if (mode === "tampered") {
    const wrong = sign(`tampered-${now}`);
    if (wrong.ok) return said(wrong);
    if (config.scheme === "asymmetric") return said({ headers: { ...headers, [config.signatureHeader]: "deadbeef" } });
  }
  return said();
}
