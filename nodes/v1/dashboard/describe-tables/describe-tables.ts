// Follows buildSchemaDescription of Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/v3/services/aiQueryService.server.ts.
import { querySchemas } from "../../trql/lib/tables.ts";
import type { ColumnSchema, TableSchema } from "../../trql/lib/tsql/index.ts";

function column({ name, type, coreColumn, description, valueMap, allowedValues, example }: ColumnSchema) {
  const values = valueMap ? Object.values(valueMap) : (allowedValues ?? []);
  return [
    `- ${name} (${type})${coreColumn ? " [CORE]" : ""}${description ? `: ${description}` : ""}`,
    ...(values.length > 0 && values.length <= 20 ? [`  Allowed values: ${values.join(", ")}`] : []),
    ...(example ? [`  Example: ${example}`] : []),
  ];
}

function table({ name, description, columns }: TableSchema) {
  const all = Object.values(columns);
  const core = all.filter(({ coreColumn }) => coreColumn).map(({ name }) => name);
  return [
    `## Table: ${name}`, ...(description ? [description] : []), "",
    ...(core.length > 0 ? [`Core columns (use these as defaults): ${core.join(", ")}`, ""] : []),
    "Columns:", ...all.flatMap(column), "",
  ].join("\n");
}

export default function execute() {
  return { tables: querySchemas.filter(({ hidden }) => !hidden).map(table).join("\n") };
}
