// How a widget is drawn, as packages/core/src/v3/schemas/query.ts of the original says.
export type Chart = {
  chartType: "bar" | "line";
  xAxisColumn: string | null;
  yAxisColumns: string[];
  groupByColumn: string | null;
  stacked: boolean;
  sortByColumn: string | null;
  sortDirection: "asc" | "desc";
  aggregation: "sum" | "avg" | "count" | "min" | "max";
  seriesColors?: Record<string, string>;
};
export type BigNumber = {
  column: string;
  aggregation: "sum" | "avg" | "count" | "min" | "max" | "first" | "last";
  sortDirection?: "asc" | "desc";
  abbreviate: boolean;
  prefix?: string;
  suffix?: string;
};
export type Display =
  | { type: "table"; prettyFormatting: boolean; sorting: { desc: boolean; id: string }[] }
  | ({ type: "chart" } & Chart)
  | ({ type: "bignumber" } & BigNumber)
  | { type: "title" };

export type LayoutItem = { i: string; x: number; y: number; w: number; h: number; minH?: number; maxH?: number };
export type BuiltInDashboard = {
  key: string;
  title: string;
  layout: { version: "1"; layout: LayoutItem[]; widgets: Record<string, { title: string; query: string; display: Display; fillGaps?: boolean }> };
  /** The filters above it: tasks and queues when it names none. */
  filters?: string[];
};
