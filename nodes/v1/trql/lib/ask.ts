// Runs a question in TRQL on ClickHouse, for one environment. As apps/webapp/app/services/queryService.server.ts and
// internal-packages/clickhouse/src/client/tsql.ts of the original do.
import parse from "parse-duration";
import { call, fail, Refused, type Context } from "../../clickhouse/lib/clickhouse.ts";
import { detectQueryTables } from "./detect.ts";
import { querySchemas } from "./tables.ts";
import {
  calculateTimeBucketInterval, compileTSQL, intervalToSeconds, parseTSQLSelect, sanitizeErrorMessage, transformResults,
  type OutputColumnMetadata, type SelectQuery, type SelectSetQuery, type TableSchema, type WhereClauseCondition, type WindowCondition,
} from "./tsql/index.ts";

export type Row = Record<string, unknown>;
export type Environment = { id: string; slug: string; projectId: string; projectRef: string; organizationId: string };
/** What the ids of a project and an environment are shown as. */
export type Names = { project: Record<string, string>; environment: Record<string, string> };
export type Question = {
  query: string; environment: Environment; period?: string | null; from?: string | null; to?: string | null;
  /** How far it looks: the environment when left out. A wider one needs the names of what is there. */
  scope?: "environment" | "project" | "organization" | null; names?: Names | null;
  /** Columns that must hold one of these. */
  only?: Record<string, (string | number)[]>;
  /** Fills the buckets with nothing in them. */
  fillGaps?: boolean; minBucketSeconds?: number;
  /** An alert asks: of any age, and its tables are limited to the windows it names, or by the question alone. */
  alert?: { fullRetention?: boolean; windows?: WindowCondition[] };
};

const DAY_MS = 86_400_000;
const LIMITS = { days: 30, defaultPeriod: "7d", rows: 10_000, seconds: 10 };
const SETTINGS = {
  default_format: "JSONEachRow",
  output_format_json_quote_64bit_integers: 0,
  output_format_json_quote_64bit_floats: 0,
  max_execution_time: LIMITS.seconds,
  timeout_overflow_mode: "throw",
  max_memory_usage: 1_073_741_824,
  max_ast_elements: 4_000_000,
  max_expanded_ast_elements: 4_000_000,
  format_csv_allow_double_quotes: 0,
  allow_experimental_correlated_subqueries: 0,
  wait_end_of_query: 1,
  readonly: 1,
};

const named = (name?: string) => querySchemas.find((table) => table.name.toLowerCase() === name?.toLowerCase());

/** The table the time asked for is about: the outer FROM, through the questions inside it. */
function fromTable(ast: SelectQuery | SelectSetQuery): string | undefined {
  if (ast.expression_type === "select_set_query") {
    return [ast.initial_select_query, ...ast.subsequent_select_queries.map((next) => next.select_query)].map(fromTable).find((name) => name !== undefined);
  }
  const table = ast.select_from?.table;
  if (table?.expression_type === "field") return typeof table.chain[0] === "string" ? table.chain[0] : undefined;
  return table?.expression_type === "select_query" || table?.expression_type === "select_set_query" ? fromTable(table) : undefined;
}

function read(query: string): { main?: TableSchema; all: TableSchema[] } {
  try {
    const ast = parseTSQLSelect(query);
    const names = detectQueryTables(query, new Set(querySchemas.map((table) => table.name)), ast) ?? [];
    return { main: named(fromTable(ast)), all: names.flatMap((name) => named(name) ?? []) };
  } catch {
    return { all: [] }; // What is wrong with it is said when it is compiled.
  }
}

const date = (text?: string | null) => (text ? new Date(/^\d+$/.test(text) ? Number(text) : text) : undefined);
const floor = (time: Date, seconds?: number) => (seconds ? new Date(Math.floor(time.getTime() / (seconds * 1000)) * seconds * 1000) : time);

/** The time asked for: what the question is limited to when it names none, and the ends its buckets are cut for. */
function times({ period, from, to }: Question, now: number, align?: number) {
  const ms = parse(period || LIMITS.defaultPeriod) ?? 7 * DAY_MS;
  const [start, end] = period ? [undefined, undefined] : [date(from), date(to)];
  const since = floor(start ?? new Date(now - ms), align);
  const until = end && floor(end, align);
  const limit: WhereClauseCondition = start && until ? { op: "between", low: since, high: until } : until ? { op: "lte", value: until } : { op: "gte", value: since };
  return { limit, range: { from: until && !start ? floor(new Date(until.getTime() - ms), align) : since, to: until ?? floor(new Date(now), align) } };
}

/** The coarser copy of a table, when the buckets are wide enough for it. */
function coarser(table: TableSchema, range: { from: Date; to: Date }, least?: number): TableSchema {
  const seconds = intervalToSeconds(calculateTimeBucketInterval(range.from, range.to, table.timeBucketThresholds, least));
  const copy = table.rollups?.toSorted((a, b) => b.minIntervalSeconds - a.minIntervalSeconds).find((one) => one.minIntervalSeconds <= seconds);
  return copy ? { ...table, clickhouseName: copy.clickhouseName } : table;
}

/** The question as ClickHouse gets it. */
export function compile(input: Question, now: number) {
  const { environment: env, scope, only = {}, fillGaps, minBucketSeconds, alert } = input;
  const { main, all } = read(input.query);
  const align = main?.queryCache?.alignSeconds;
  const { limit, range } = times(input, now, align);
  const oldest = floor(new Date(now - LIMITS.days * DAY_MS), align);
  const everyones = all.length > 0 && all.every((table) => !table.tenantColumns);
  const compiled = compileTSQL(input.query, {
    tableSchema: main?.rollups ? querySchemas.map((table) => (table === main ? coarser(table, range, minBucketSeconds) : table)) : querySchemas,
    enforcedWhereClause: {
      ...(everyones ? {} : {
        organization_id: { op: "eq", value: env.organizationId },
        ...(scope === "organization" ? {} : { project_id: { op: "eq", value: env.projectId } }),
        ...(scope === "organization" || scope === "project" ? {} : { environment_id: { op: "eq", value: env.id } }),
      }),
      ...Object.fromEntries(Object.entries(only).filter(([, values]) => values.length > 0).map(([column, values]) => [column, { op: "in" as const, values }])),
    },
    enforcedTableConditions: alert ? {} : Object.fromEntries(querySchemas.flatMap((table) =>
      table.timeConstraint && (table.tenantColumns || table === main) ? [[table.name, { [table.timeConstraint]: { op: "gte" as const, value: oldest } }]] : [])),
    whereClauseFallback: main?.timeConstraint && !alert?.fullRetention && !alert?.windows ? { [main.timeConstraint]: limit } : {},
    windowConditions: alert?.windows,
    // One more than is given back.
    settings: { maxRows: LIMITS.rows + 1 },
    fieldMappings: mappings(input, everyones),
    timeRange: range,
    fillGaps,
    minBucketSeconds,
  });
  const since = "op" in limit && limit.op === "lte" ? undefined : range.from;
  return { ...compiled, range, everyones, cache: main?.queryCache?.ttlSeconds, clipped: since !== undefined && since < oldest };
}

const mappings = ({ environment: env, scope, names }: Question, none: boolean): Names =>
  (none ? { project: {}, environment: {} } : names && scope && scope !== "environment" ? names : { project: { [env.projectId]: env.projectRef }, environment: { [env.id]: env.slug } });

const MEASURES = ["read_rows", "read_bytes", "written_rows", "written_bytes", "total_rows_to_read", "result_rows", "result_bytes", "elapsed_ns"];
/** What it took, as the original tells it. */
const statsOf = (summary: Record<string, string>) => ({
  ...Object.fromEntries(MEASURES.map((name) => [name, String(summary[name] ?? 0)])),
  byte_seconds: String(Number(summary.elapsed_ns) > 0 ? Number(summary.read_bytes ?? 0) / (Number(summary.elapsed_ns) / 1e9) : 0),
});

/** The rows, their columns in the order asked, the time the question was limited to, and what was left out of the answer. */
export async function ask(input: Question, ctx: Context & { now: number }) {
  try {
    const { sql, params, cache, everyones, columns, hiddenColumns, range, clipped } = compile(input, ctx.now);
    const { text, summary } = await call(ctx, { sql, params, settings: { ...SETTINGS, ...(cache && { use_query_cache: 1, query_cache_ttl: cache }), ...(input.alert && { session_timezone: "UTC" }) }, timeoutMs: (LIMITS.seconds + 5) * 1000 });
    const lines = text.split("\n").filter(Boolean);
    const all = lines.slice(0, LIMITS.rows).map((line) => JSON.parse(line) as Row);
    return {
      rows: transformResults(all, querySchemas, { fieldMappings: mappings(input, everyones) }) as Row[], columns: columns as OutputColumnMetadata[], range,
      hiddenColumns: hiddenColumns ?? null, stats: statsOf(summary), reachedMaxRows: lines.length > LIMITS.rows, periodClipped: clipped ? LIMITS.days : null, maxQueryPeriod: LIMITS.days,
    };
  } catch (err) {
    if ((err as { code?: string }).code === "upstream_unavailable") throw err;
    const said = err instanceof Refused ? `Unable to query clickhouse: ${err.message}` : (err as Error).message;
    throw fail("trql_invalid", sanitizeErrorMessage(said, querySchemas));
  }
}
