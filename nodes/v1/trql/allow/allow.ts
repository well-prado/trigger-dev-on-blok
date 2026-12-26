// Lets a caller ask only of the tables its scopes open.
import { need } from "../../tokens/lib/lib.mjs";
import { detectQueryTables } from "../lib/detect.ts";
import { querySchemas } from "../lib/tables.ts";

export default function execute({ scopes = [], query }: { scopes?: string[]; query?: unknown }) {
  const tables = typeof query === "string" ? (detectQueryTables(query, new Set(querySchemas.map(({ name }) => name))) ?? []) : [];
  if (tables.length > 0) {
    try {
      need(scopes, "read", [], tables.map((name) => `query:${name}`));
      return { allowed: true };
    } catch {} // Then it must open them all, and that is what the refusal says.
  }
  need(scopes, "read", ["query"]);
  return { allowed: true };
}
