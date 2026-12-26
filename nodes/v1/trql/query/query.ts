// Answers a question in TRQL, as JSON or CSV.
import type { Context } from "../../clickhouse/lib/clickhouse.ts";
import { ask, type Question, type Row } from "../lib/ask.ts";
import type { OutputColumnMetadata } from "../lib/tsql/index.ts";

function cell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "object" ? JSON.stringify(value) : String(value);
  // A spreadsheet would run it.
  const safe = /^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
const csv = (rows: Row[], columns: OutputColumnMetadata[]) =>
  columns.length === 0 ? "" : [columns.map(({ name }) => cell(name)), ...rows.map((row) => columns.map(({ name }) => cell(row[name])))].map((line) => line.join(",")).join("\n");

export default async function execute({ format, ...question }: Question & { format?: "json" | "csv" | null }, ctx: Context & { now: number }) {
  const { rows, columns } = await ask(question, ctx);
  // As text: on its way to the caller an object would lose the order of its columns.
  return { answer: JSON.stringify(format === "csv" ? { format: "csv", results: csv(rows, columns) } : { format: "json", results: rows }) };
}
