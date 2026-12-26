// The one place the s3 nodes make Bun's built-in S3 client and turn its failures into the common codes
// (STANDARD.md). Keys come only from the step's `s3` connection; no message carries the secret.
import { S3Client } from "bun";

export type Conn = { accessKeyId?: string; secretAccessKey?: string; bucket?: string; region?: string; endpoint?: string; apiBase?: string };
export type Ctx = { stepStarts?: number | null; connections?: { s3?: Conn } };

const RETRYABLE = new Set(["rate_limited", "upstream_unavailable"]);
export const fail = (code: string, message: string) => Object.assign(new Error(message), { code, retryable: RETRYABLE.has(code) });

// The connection as a client. `endpoint` (or `apiBase`, the catalog's usual name) is an S3-compatible store; requests
// are path-style (<endpoint>/<bucket>/<key>).
export function client(conn: Conn = {}) {
  for (const f of ["accessKeyId", "secretAccessKey"] as const) if (!conn[f]) throw fail("unauthorized", `the s3 connection has no ${f} field`);
  if (!conn.bucket) throw fail("invalid_input", "the s3 connection has no bucket field");
  const { accessKeyId, secretAccessKey, bucket, region } = conn;
  return new S3Client({ accessKeyId, secretAccessKey, bucket, region, endpoint: conn.endpoint ?? conn.apiBase });
}

const UNAUTHORIZED = /^(InvalidAccessKeyId|SignatureDoesNotMatch|ExpiredToken|InvalidToken|TokenRefreshRequired|AuthorizationHeaderMalformed)$/;
const FORBIDDEN = /^(AccessDenied|AllAccessDisabled|AccountProblem|InvalidObjectState)$/;
const NOT_FOUND = /^(NoSuchKey|NoSuchBucket|NotFound)$/;
const DOWN = /^(InternalError|ServiceUnavailable|UnknownError|RequestTimeout|Connection\w*|FailedToOpenSocket|Timeout\w*|E[A-Z]+)$/;

// Bun's S3Error carries S3's own code (AccessDenied, SlowDown, …) or Bun's for a lost connection (ConnectionRefused,
// ConnectionClosed, …), and no HTTP status: the code decides. Anything that is not an S3Error is passed on as is.
export function s3Failure(e: any, what: string) {
  if (e?.name !== "S3Error") return e;
  const code = String(e.code);
  if (code === "SlowDown" || code === "TooManyRequests") return fail("rate_limited", `S3 asked to slow down (${code}) on ${what}`);
  if (DOWN.test(code)) return fail("upstream_unavailable", `S3 did not answer ${what} (${code})`);
  if (UNAUTHORIZED.test(code)) return fail("unauthorized", `S3 refused the credentials on ${what} (${code}): ${e.message}`);
  if (FORBIDDEN.test(code)) return fail("forbidden", `S3 refused ${what} (${code}): ${e.message}`);
  if (NOT_FOUND.test(code)) return fail("not_found", `S3 has no ${code === "NoSuchBucket" ? "such bucket" : "object"} for ${what} (${code})`);
  if (code === "PreconditionFailed" || code === "OperationAborted") return fail("conflict", `S3 refused ${what} (${code}): ${e.message}`);
  return fail("invalid_input", `S3 refused ${what} (${code}): ${e.message}`);
}
