import { querySchemas } from "../../trql/lib/tables.ts";
import { MonitoringAlertsAnalyzeBodySchema } from "../lib/bodies.ts";
import { analyzeQueryForAlert } from "../lib/query-alerts/analyze.ts";

export default async function execute({ body }: { body: unknown }) {
  const read = MonitoringAlertsAnalyzeBodySchema.safeParse(body);
  if (!read.success) return { status: 400, body: JSON.stringify({ error: "Invalid request body", issues: read.error.issues }) };
  return { status: 200, body: JSON.stringify({ analysis: analyzeQueryForAlert(read.data.query.trim(), { tableSchemas: querySchemas, flags: { QUEUE_METRICS: true } }) }) };
}
