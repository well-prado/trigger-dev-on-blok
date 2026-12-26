// s3/presign@1: signs a time-limited GET or PUT URL for one object with Bun's built-in S3 client; implements
// storage/presign@1. The signature is computed here from the step's `s3` connection: no request goes out and nothing
// changes, so it has no effects. A PUT URL signed with contentType must be used with that Content-Type.
import { client, type Ctx } from "../lib/client";

type Input = { key: string; method?: "GET" | "PUT"; expiresIn?: number; contentType?: string };
type Output = { url: string; method: "GET" | "PUT"; expiresAt: string };

export default async function execute(input: Input, ctx: Ctx): Promise<Output> {
  const method = input.method ?? "GET";
  const expiresIn = input.expiresIn ?? 3600;
  const expiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();
  const url = client(ctx.connections?.s3).presign(input.key, { method, expiresIn, ...(input.contentType ? { type: input.contentType } : {}) });
  return { url, method, expiresAt };
}
