// Where the files are: in the object store of the `s3` connection, or, on a server without one, in the table `files`, which the
// routes of workflows/v1/files write and read with an address signed here.
import { createHmac } from "node:crypto";
import { client, type Conn, fail, s3Failure } from "../../s3/lib/client";

type Sql = (text: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number }>;
export type Ctx = { now: number; sql: Sql; connections?: { s3?: Conn; key?: { secret?: string } } };
export type Method = "GET" | "PUT";

const SECONDS = 300;
const escape = (text: string) => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The same signature as url/sign@1, which url/verify@1 checks: the path, a new line, and the query sorted. */
function signed(origin: string, key: string, method: Method, ctx: Ctx): string {
  const secret = ctx.connections?.key?.secret;
  if (!secret) throw fail("unauthorized", "the key connection has no secret field");
  const query = Object.entries({ expires: String(Math.floor(ctx.now / 1000) + SECONDS), key, method }).map(([name, value]) => `${name}=${escape(value)}`).join("&");
  return `${origin}/files?${query}&signature=${createHmac("sha256", secret).update(`/files\n${query}`).digest("base64url")}`;
}

export function store(ctx: Ctx) {
  const conn = ctx.connections?.s3;
  const s3 = conn && Object.keys(conn).length > 0 ? client(conn) : null;
  return {
    /** An address that opens one file for some minutes. */
    address: (origin: string, key: string, method: Method) => s3 ? s3.presign(key, { method, expiresIn: SECONDS }) : signed(origin, key, method, ctx),

    /** How long a file is, or null when there is none. */
    async size(key: string): Promise<number | null> {
      if (!s3) return (await ctx.sql("SELECT octet_length(body) AS size FROM files WHERE key = $1", [key])).rows[0]?.size ?? null;
      try {
        return (await s3.stat(key)).size;
      } catch (error) {
        return missing(error, key);
      }
    },

    /** Its bytes from one place up to another. */
    async bytes(key: string, from: number, to: number): Promise<Buffer> {
      if (s3) return Buffer.from(await s3.file(key).slice(from, to).arrayBuffer());
      const { rows } = await ctx.sql("SELECT encode(substring(body FROM $2::int FOR $3::int), 'base64') AS part FROM files WHERE key = $1", [key, from + 1, to - from]);
      return Buffer.from(rows[0]?.part ?? "", "base64");
    },

    /** Copies one, and says if there was one to copy. */
    async copy(from: string, to: string): Promise<boolean> {
      if (!s3) {
        const { rows } = await ctx.sql(
          `INSERT INTO files (key, content_type, body) SELECT $2, content_type, body FROM files WHERE key = $1
           ON CONFLICT (key) DO UPDATE SET content_type = excluded.content_type, body = excluded.body, updated_at = now() RETURNING key`,
          [from, to],
        );
        return rows.length > 0;
      }
      try {
        const { type } = await s3.stat(from);
        await s3.write(to, s3.file(from), { type });
        return true;
      } catch (error) {
        missing(error, `copy ${from} to ${to}`);
        return false;
      }
    },
  };
}

/** Null for a file that is not there; any other failure goes on, with its common code. */
function missing(error: unknown, what: string): null {
  const known = s3Failure(error, what);
  if (known?.code === "not_found") return null;
  throw known;
}
