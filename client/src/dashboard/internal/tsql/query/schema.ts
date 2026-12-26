// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): internal-packages/tsql/src/query/schema.ts.
import type { BucketThreshold } from "~/internal/tsql/query/time_buckets";

/**
 * ClickHouse data types supported by TSQL
 */
export type ClickHouseType =
  | "String"
  | "UInt8"
  | "UInt16"
  | "UInt32"
  | "UInt64"
  | "Int8"
  | "Int16"
  | "Int32"
  | "Int64"
  | "Float32"
  | "Float64"
  | "Date"
  | "Date32"
  | "DateTime"
  | "DateTime64"
  | "DateTime64(3)"
  | "DateTime64(9)"
  | "Decimal64(12)"
  | "UUID"
  | "Bool"
  | "JSON"
  | "Nullable(String)"
  | "Nullable(UInt8)"
  | "Nullable(UInt16)"
  | "Nullable(UInt32)"
  | "Nullable(UInt64)"
  | "Nullable(Int8)"
  | "Nullable(Int16)"
  | "Nullable(Int32)"
  | "Nullable(Int64)"
  | "Nullable(Float32)"
  | "Nullable(Float64)"
  | "Nullable(Date)"
  | "Nullable(Date32)"
  | "Nullable(DateTime)"
  | "Nullable(DateTime64)"
  | "Nullable(UUID)"
  | "Nullable(Bool)"
  | "LowCardinality(String)"
  | `Array(${string})`
  | `Map(${string}, ${string})`;

/**
 * Schema definition for a single column
 */
export interface ColumnSchema {
  /** The name of the column as exposed to TSQL queries */
  name: string;
  /** The actual ClickHouse column name (if different from `name`) */
  clickhouseName?: string;
  /** The ClickHouse data type */
  type: ClickHouseType;
  /** Whether this column can be selected */
  selectable?: boolean;
  /** Whether this column can be used in WHERE clauses */
  filterable?: boolean;
  /** Whether this column can be used in ORDER BY clauses */
  sortable?: boolean;
  /** Whether this column can be used in GROUP BY clauses */
  groupable?: boolean;
  /** Description of the column for documentation/autocomplete */
  description?: string;
  /** Allowed values for this column (for enum-like columns) */
  allowedValues?: string[];
  /**
   * Map of internal values to user-friendly display names (for enum-like columns)
   * Key: internal ClickHouse value (e.g., "COMPLETED_SUCCESSFULLY")
   * Value: user-friendly display name (e.g., "Completed")
   *
   * When set, users can write queries using the user-friendly names,
   * and results will display user-friendly names instead of internal values.
   */
  valueMap?: Record<string, string>;
  /**
   * For virtual (computed) columns: the raw ClickHouse SQL expression.
   * Use actual ClickHouse column names in the expression.
   *
   * When set, this column becomes a virtual column that doesn't exist in the
   * underlying table but is computed from the expression at query time.
   *
   * @example
   * ```typescript
   * {
   *   name: "execution_duration",
   *   type: "Nullable(Int64)",
   *   expression: "dateDiff('millisecond', started_at, completed_at)",
   *   description: "Time between started_at and completed_at in milliseconds"
   * }
   * ```
   */
  expression?: string;
  /**
   * Custom render type for UI display.
   *
   * When set, the UI can use this to render the column with a custom component
   * instead of the default renderer based on ClickHouseType.
   *
   * Common custom render types:
   * - "runStatus" - Task run status badges
   * - "cost" - Cost formatting (cents to dollars)
   * - "duration" - Duration formatting (ms to human-readable)
   *
   * Custom types can be defined by consumers without modifying this package.
   *
   * @example
   * ```typescript
   * {
   *   name: "status",
   *   type: "LowCardinality(String)",
   *   customRenderType: "runStatus",
   * }
   * ```
   */
  customRenderType?: string;
  /**
   * Gap-fill behavior when the opt-in `fillGaps` feature emits rows for empty
   * time buckets: `"carry"` = gauge (LOCF via INTERPOLATE), `"zero"` (default)
   * = counter (missing buckets get 0).
   */
  fillMode?: "zero" | "carry";
  /**
   * Aggregate-state column whose states only merge correctly within one value of the
   * named column(s) (e.g. per-queue counter states). Queries referencing it must GROUP BY
   * every listed column or pin each to a single value; other shapes fail to compile.
   */
  mergeGroupKey?: string | string[];
  /**
   * Example value for documentation purposes.
   *
   * Used in help/documentation UI to show users what values look like.
   *
   * @example
   * ```typescript
   * {
   *   name: "run_id",
   *   type: "String",
   *   example: "run_abc123",
   * }
   * ```
   */
  example?: string;
  /**
   * Whether this is a core column that should be included in default queries.
   *
   * Core columns represent the essential information for a table and are suggested
   * as alternatives when users attempt to use SELECT * (which has poor performance
   * in columnar databases like ClickHouse).
   *
   * @example
   * ```typescript
   * {
   *   name: "run_id",
   *   type: "String",
   *   coreColumn: true,
   * }
   * ```
   */
  coreColumn?: boolean;
  /**
   * Name of the runtime field mapping to use for value translation.
   * When set, values are translated using the mapping provided at query time.
   *
   * Unlike `valueMap` which is static and defined in the schema, `fieldMapping`
   * references a mapping that is provided at runtime via `FieldMappings`.
   *
   * - During query compilation: external values → internal values
   * - During result transformation: internal values → external values (or null if unmapped)
   *
   * @example
   * ```typescript
   * {
   *   name: "project_ref",
   *   clickhouseName: "project_id",  // Maps to actual CH column
   *   type: "String",
   *   fieldMapping: "project",  // Uses runtime "project" mapping
   * }
   * ```
   */
  fieldMapping?: string;
  /**
   * Transform function for user input values in WHERE clauses.
   *
   * When set, this function is called to transform user-provided values before
   * they are used in comparisons. This is useful for columns where:
   * - Users query with prefixed IDs (e.g., "batch_xyz") but the column stores raw values ("xyz")
   * - Values need normalization before comparison
   *
   * The function receives the user's input string and returns the transformed value
   * to use in the actual ClickHouse query.
   *
   * For output transformation (adding prefixes in SELECT), use `expression` instead.
   *
   * @example
   * ```typescript
   * {
   *   name: "batch_id",
   *   type: "String",
   *   // Strip "batch_" prefix from user input in WHERE clauses
   *   whereTransform: (value) => value.replace(/^batch_/, ""),
   *   // Add prefix back in SELECT output
   *   expression: "if(batch_id = '', NULL, concat('batch_', batch_id))",
   * }
   * ```
   */
  whereTransform?: (value: string) => string;
  /**
   * Value to use when comparing to NULL for this column.
   *
   * When set, NULL comparisons (IS NULL, IS NOT NULL, = NULL, != NULL) are
   * transformed to compare against this value instead. This is useful for
   * JSON/Object columns where "empty" is represented as '{}' rather than NULL.
   *
   * @example
   * ```typescript
   * {
   *   name: "error",
   *   type: "JSON",
   *   nullValue: "'{}'",  // error IS NULL → error = '{}'
   * }
   * ```
   */
  nullValue?: string;
  /**
   * Alternative text column to use when selecting or comparing the full JSON value.
   *
   * For JSON columns, this allows using a pre-materialized string column
   * which is more efficient than reading from the JSON column directly.
   *
   * @example
   * ```typescript
   * {
   *   name: "output",
   *   type: "JSON",
   *   textColumn: "output_text",
   * }
   * ```
   */
  textColumn?: string;
  /**
   * Prefix path for JSON column data access.
   *
   * When set, user paths like `output.message` are automatically transformed
   * to `output.data.message` in the actual query, and result aliases exclude
   * the prefix (e.g., `output_message` instead of `output_data_message`).
   *
   * This is useful when JSON data is stored wrapped in a container object
   * (e.g., `{"data": actualData}`) to handle arrays and primitives.
   *
   * @example
   * ```typescript
   * {
   *   name: "output",
   *   type: "JSON",
   *   dataPrefix: "data",  // output.message → output.data.message
   * }
   * ```
   */
  dataPrefix?: string;
}

/**
 * Display format types for column values.
 *
 * These tell the UI how to render values without changing the underlying data type.
 * Includes both existing custom render types and new format hint types.
 */
export type ColumnFormatType =
  // Existing custom render types
  | "runId"
  | "runStatus"
  | "duration"
  | "durationNs"
  | "durationSeconds"
  | "costInDollars"
  | "cost"
  | "machine"
  | "environment"
  | "environmentType"
  | "project"
  | "queue"
  | "tags"
  | "number"
  // Format hint types (used by prettyFormat())
  | "bytes"
  | "decimalBytes"
  | "quantity"
  | "percent";

/**
 * Metadata for a column in query results.
 *
 * This is returned by the TSQL compiler to describe each column in the SELECT clause,
 * allowing the UI to render columns appropriately without inspecting result values.
 */
export interface OutputColumnMetadata {
  /** Column name in the result set (after AS aliasing) */
  name: string;
  /** ClickHouse data type (from schema or inferred for computed expressions) */
  type: ClickHouseType;
  /**
   * Custom render type from schema, if specified.
   * When set, the UI should use a custom renderer instead of the default for the ClickHouseType.
   */
  customRenderType?: string;
  /**
   * Description from the schema column definition, if available.
   * Only present for columns or virtual columns defined in the table schema.
   */
  description?: string;
  /**
   * Display format hint — tells the UI how to render numeric values.
   *
   * Set by `prettyFormat(expr, 'formatType')` in TSQL queries.
   * The underlying value remains numeric (for charts), but the UI uses this
   * hint for axis labels, table cells, and tooltips.
   *
   * Also auto-populated from `customRenderType` when not explicitly set.
   */
  format?: ColumnFormatType;
}

/**
 * Configuration for tenant isolation columns
 * These columns are automatically added to WHERE clauses
 */
export interface TenantColumnConfig {
  /** The column name for organization ID filtering */
  organizationId: string;
  /** The column name for project ID filtering */
  projectId: string;
  /** The column name for environment ID filtering */
  environmentId: string;
}

/**
 * Required filter that is always applied to queries on a table
 */
export interface RequiredFilter {
  /** The ClickHouse column name to filter on */
  column: string;
  /** The value the column must equal */
  value: string;
}

/**
 * Schema definition for a table
 */
export interface TableSchema {
  /** The name of the table as exposed to TSQL queries */
  name: string;
  /** The fully qualified ClickHouse table name (e.g., "trigger_dev.task_runs_v2") */
  clickhouseName: string;
  /** Column definitions for this table */
  columns: Record<string, ColumnSchema>;
  /** Tenant isolation column configuration. Omit for global tables with no tenant scoping. */
  tenantColumns?: TenantColumnConfig;
  /** Description of the table for documentation/autocomplete */
  description?: string;
  /** Whether this table can be joined to other tables */
  joinable?: boolean;
  /**
   * Required filters that are always applied to queries on this table.
   * These are injected into the WHERE clause automatically, similar to tenant isolation.
   */
  requiredFilters?: RequiredFilter[];
  /**
   * The TSQL column name used as the time constraint for `timeBucket()`.
   *
   * When set, `timeBucket()` resolves to `toStartOfInterval(clickhouse_column, INTERVAL ...)`,
   * using the ClickHouse column name mapped from this TSQL column.
   *
   * @example
   * ```typescript
   * {
   *   name: "runs",
   *   timeConstraint: "triggered_at", // TSQL column name; maps to CH column "created_at"
   *   columns: {
   *     triggered_at: { name: "triggered_at", clickhouseName: "created_at", ...column("DateTime64") },
   *   },
   * }
   * ```
   */
  timeConstraint?: string;
  /**
   * Custom time bucket thresholds for this table.
   * When set, timeBucket() uses these instead of the global defaults.
   * Useful when the table's time granularity differs from the standard (e.g., metrics
   * pre-aggregated into 10-second buckets shouldn't go below 10-second intervals).
   */
  timeBucketThresholds?: BucketThreshold[];
  /**
   * Whether to add the FINAL keyword when querying this table.
   * This should be set to `true` for ReplacingMergeTree tables where deduplication
   * is needed to get correct results. Not needed for plain MergeTree tables.
   */
  useFinal?: boolean;
  /**
   * Coarser physical rollups with an identical logical schema, substituted by callers
   * (not the printer) when the timeBucket() interval is at least minIntervalSeconds.
   */
  rollups?: Array<{ minIntervalSeconds: number; clickhouseName: string }>;
  /**
   * Opt into the ClickHouse query cache; callers align time bounds to alignSeconds
   * so repeated auto-refresh queries share cache entries.
   */
  queryCache?: { ttlSeconds: number; alignSeconds: number };
  /**
   * Excluded from user-facing listings (query editor, schema docs, schema API) by
   * callers; the engine still compiles queries against it.
   */
  hidden?: boolean;
  /**
   * Names the connection pool callers should read this table through, for a read family heavy
   * enough to want its own capacity. Callers resolve the name; unset means the default pool.
   */
  queryClient?: string;
}

/**
 * Create a basic column schema with common defaults
 */
export function column(
  type: ClickHouseType,
  options: Partial<Omit<ColumnSchema, "name" | "type">> = {}
): Omit<ColumnSchema, "name"> {
  return {
    type,
    selectable: true,
    filterable: true,
    sortable: true,
    groupable: true,
    ...options,
  };
}

/**
 * Get all allowed user-friendly values for a column
 * Used for validation and autocomplete
 *
 * @param col - The column schema
 * @returns Array of allowed user-friendly values, or allowedValues if no valueMap exists
 */
export function getAllowedUserValues(col: ColumnSchema): string[] {
  if (col.valueMap) {
    return Object.values(col.valueMap);
  }
  return col.allowedValues ?? [];
}

/**
 * Check if a user-provided value is valid for a column (case-insensitive)
 *
 * @param col - The column schema
 * @param userValue - The user-provided value to validate
 * @returns true if the value is valid, false otherwise
 */
export function isValidUserValue(col: ColumnSchema, userValue: string): boolean {
  const allowedValues = getAllowedUserValues(col);
  if (allowedValues.length === 0) {
    return true; // No restrictions
  }

  const lowerUserValue = userValue.toLowerCase();
  return allowedValues.some((v) => v.toLowerCase() === lowerUserValue);
}

/**
 * Get the names of core columns for a table.
 *
 * Core columns are the essential columns that should be used when users
 * need a default set of columns (e.g., as an alternative to SELECT *).
 *
 * @param table - The table schema
 * @returns Array of core column names, empty if none are marked as core
 */
export function getCoreColumns(table: TableSchema): string[] {
  return Object.values(table.columns)
    .filter((col) => col.coreColumn === true)
    .map((col) => col.name);
}
