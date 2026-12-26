// From apps/webapp/app/v3/services/alerts/queryAlerts/queryAlertPrefill.server.ts of Trigger.dev 4.9.10 (Apache-2.0); with what it needs of components/alerts/queryAlertLink.ts.
import { analyzeQueryForAlert, QUERY_ALERT_ANALYZER_VERSION, suggestQueryAlertName, type QueryAlertAnalysis } from "../../monitoring-alerts/lib/query-alerts/analyze.ts";
import { querySchemas } from "../../trql/lib/tables.ts";

export const MAX_WATCH_QUERY_LENGTH = 8192;

export const UNUSABLE_QUERY = "This query can't be used for an alert.";

export type QueryAlertMode = "threshold" | "absence" | "match";

export type QueryAlertPrefill = {
  query: string;
  name?: string;
  period: string;
  analysis: QueryAlertAnalysis;
  names: Record<string, string>;
  mode?: QueryAlertMode;
  measure?: string;
  operator?: ">" | "<";
  value?: number;
  windowSec?: number;
  windowMinutes?: number;
  expiry?: string;
  notifiers?: string[];
};

export function queryAlertNameKey(mode: QueryAlertMode, measure?: string) {
  return `${mode}:${measure ?? ""}`;
}

export function decodeQueryParam(value: string): string | undefined {
  try {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
    return new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.from(binary, (char) => char.charCodeAt(0))
    );
  } catch {
    return undefined;
  }
}

export type QuerySignalOption = {
  id: string;
  label: string;
  mode: "threshold" | "match";
  measure?: string;
};

export function querySignalOptions(analysis: QueryAlertAnalysis): QuerySignalOption[] {
  return analysis.modes.flatMap((mode): QuerySignalOption[] =>
    mode.mode === "threshold"
      ? mode.measures.map((measure) => ({
          id: `threshold:${measure.column}`,
          label: measure.column,
          mode: "threshold",
          measure: measure.column,
        }))
      : [{ id: "match", label: `New ${mode.sourceId} rows`, mode: "match" }]
  );
}

const MODES: QueryAlertMode[] = ["threshold", "absence", "match"];
const PERIOD_PATTERN = /^\d+[mhdw]$/;
const DEFAULT_PERIOD = "7d";

function analyzeDashboardQuery(query: string): QueryAlertAnalysis {
  return analyzeQueryForAlert(query.trim(), {
    tableSchemas: querySchemas,
    flags: { QUEUE_METRICS: true },
  });
}

type Analyze = (query: string) => QueryAlertAnalysis;

export function tryAnalyzeDashboardQuery(
  query: string,
  analyze: Analyze = analyzeDashboardQuery
): QueryAlertAnalysis | null {
  try {
    return analyze(query);
  } catch {
    return null;
  }
}

function suggestedNames(analysis: QueryAlertAnalysis): Record<string, string> {
  const names: Record<string, string> = {};
  for (const signal of querySignalOptions(analysis)) {
    const modes: QueryAlertMode[] = signal.mode === "match" ? ["match"] : ["threshold", "absence"];
    for (const mode of modes) {
      names[queryAlertNameKey(mode, signal.measure)] = suggestQueryAlertName(analysis, {
        mode,
        measure: signal.measure,
      });
    }
  }
  return names;
}

function unusableAnalysis(code: string, message: string): QueryAlertAnalysis {
  return {
    ok: false,
    analyzerVersion: QUERY_ALERT_ANALYZER_VERSION,
    sources: [],
    columns: [],
    modes: [],
    unsupported: [],
    errors: [{ code, message }],
    limits: {
      minCadenceSec: 0,
      maxWindowSec: 86_400,
      maxGroups: 500,
      maxMatchRowsPerEval: 200,
      detailRows: 10,
    },
    suggestedName: "Query alert",
  };
}

export function analyzeQueryPrefill(
  query: string,
  analyze: Analyze = analyzeDashboardQuery
): Pick<QueryAlertPrefill, "analysis" | "names"> {
  const analysis = query
    ? (tryAnalyzeDashboardQuery(query, analyze) ??
      unusableAnalysis("analysis_failed", UNUSABLE_QUERY))
    : unusableAnalysis("missing_query", "The query is missing or too long to watch.");
  return { analysis, names: suggestedNames(analysis) };
}

export function queryAlertPrefill(
  searchParams: URLSearchParams,
  analyze: Analyze = analyzeDashboardQuery
): QueryAlertPrefill {
  const q = searchParams.get("q") ?? "";
  const query = q.length <= MAX_WATCH_QUERY_LENGTH ? (decodeQueryParam(q)?.trim() ?? "") : "";
  const period = searchParams.get("qperiod") ?? "";
  const mode = MODES.find((m) => m === searchParams.get("mode"));
  return {
    query,
    period: PERIOD_PATTERN.test(period) ? period : DEFAULT_PERIOD,
    ...analyzeQueryPrefill(query, analyze),
    mode,
    measure: searchParams.get("measure") ?? undefined,
  };
}
