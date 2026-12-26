// Makes the tables in ClickHouse, those that are not there yet, and has every run copied that changed while nobody kept them.
import { readFileSync } from "node:fs";
import { call, fail, Refused, type Context } from "../../clickhouse/lib/clickhouse.ts";

type Sql = { sql(text: string, params?: unknown[]): Promise<unknown> };

export default async function execute({ version }: { version: number }, ctx: Context & Sql) {
  const statements = readFileSync(new URL("./tables.sql", import.meta.url), "utf8").split(/;\s*\n/).filter((text) => text.trim());
  for (const sql of statements) {
    try {
      await call(ctx, { sql });
    } catch (err) {
      throw err instanceof Refused ? fail("provider_rejected", err.message) : err;
    }
  }
  await ctx.sql("SELECT start_analytics(CAST($1 AS integer))", [version]);
  return { version };
}
