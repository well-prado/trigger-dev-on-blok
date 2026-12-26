import { timingSafeEqual } from "node:crypto";

type Handshake = { matchParam?: string; matchValue?: string; tokenParam: string; challengeParam: string };
type Input = { method: string; isActive?: boolean | null; handshake?: Handshake | null; rejectedStatus?: number | null; tokens: { plaintext: string }[]; query: Record<string, unknown> };

const said = (status: number, body: string, type = "application/json", allow: string | null = null) => ({ status, type, body, allow });
const refused = (status: number, error: string, allow?: string) => said(status, JSON.stringify({ error }), undefined, allow);
const isSame = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export default function execute({ method, isActive, handshake, rejectedStatus, tokens, query }: Input) {
  if (!isActive) return refused(404, "Not found");
  if (method === "HEAD") return said(200, "", "text/plain");
  if (method !== "GET") return refused(405, "Method not allowed", handshake ? "GET, HEAD, POST" : "HEAD, POST");
  if (!handshake) return refused(405, "Method not allowed", "POST");
  const { matchParam, matchValue, tokenParam, challengeParam } = handshake;
  const token = query[tokenParam];
  const challenge = query[challengeParam];
  const isAsked = (!matchParam || query[matchParam] === matchValue) && challenge !== undefined;
  if (!isAsked || typeof token !== "string" || !tokens[0] || !isSame(token, tokens[0].plaintext)) return refused(rejectedStatus ?? 400, "Bad request");
  return said(200, String(challenge), "text/plain");
}
