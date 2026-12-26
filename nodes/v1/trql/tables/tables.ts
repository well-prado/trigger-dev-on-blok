// The tables TRQL knows and what each column holds, as apps/webapp/app/routes/api.v1.query.schema.ts of the original gives them.
import { querySchemas } from "../lib/tables.ts";
import type { ColumnSchema } from "../lib/tsql/index.ts";

function column({ name, type, description, example, allowedValues, valueMap, coreColumn }: ColumnSchema) {
  return {
    name,
    type,
    ...(description && { description }),
    ...(example && { example }),
    ...(allowedValues?.length && { allowedValues: valueMap ? Object.values(valueMap) : allowedValues }),
    ...(coreColumn && { coreColumn: true }),
  };
}

export default function execute() {
  const tables = querySchemas.filter(({ hidden }) => !hidden).map(({ name, description, timeConstraint, columns }) => ({ name, description, timeColumn: timeConstraint, columns: Object.values(columns).map(column) }));
  return { answer: JSON.stringify({ tables }) };
}
