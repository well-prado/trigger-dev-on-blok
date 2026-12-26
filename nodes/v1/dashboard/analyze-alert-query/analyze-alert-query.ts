import { analyzeQueryPrefill, tryAnalyzeDashboardQuery } from "../alert-lib/prefill.ts";

export default async function execute({ query }: { query: string }) {
  return { answer: JSON.stringify(analyzeQueryPrefill(query.trim())), analysis: tryAnalyzeDashboardQuery(query) };
}
