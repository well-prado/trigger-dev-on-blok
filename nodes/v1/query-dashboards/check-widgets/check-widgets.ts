// Checks the widgets of a dashboard before they are kept, as apps/webapp/app/v3/services/metricDashboard.server.ts of the
// original does: a question that names no table or column is refused now, not when the widget is drawn.
import { compile } from "../../trql/lib/ask.ts";
import type { Display } from "../lib/types.ts";

type Position = { x: number; y: number; w: number; h: number };
type Widget = { id?: string; title: string; query?: string; display: Display; fillGaps?: boolean; position?: Position };

/** The fields each kind has, and what one is when it is not given. */
const FIELDS: Record<Display["type"], Record<string, unknown>> = {
  title: {},
  table: { prettyFormatting: true, sorting: [] },
  chart: { chartType: undefined, xAxisColumn: undefined, yAxisColumns: undefined, groupByColumn: undefined, stacked: undefined, sortByColumn: undefined, sortDirection: undefined, aggregation: undefined, seriesColors: undefined },
  bignumber: { column: undefined, aggregation: undefined, sortDirection: undefined, abbreviate: false, prefix: undefined, suffix: undefined },
};
const NOBODY = { id: "validation", slug: "validation", projectId: "validation", projectRef: "validation", organizationId: "validation" };
const refuse = (message: string) => Object.assign(new Error(message), { code: "invalid_widget" });
const newId = () => crypto.randomUUID().replaceAll("-", "").slice(0, 8);

function display(given: Display): Display {
  const fields = Object.entries(FIELDS[given.type]).map(([name, otherwise]) => [name, (given as Record<string, unknown>)[name] ?? otherwise]);
  // A null is a choice: a chart with no group.
  return { type: given.type, ...Object.fromEntries(fields.map(([name, value]) => [name, value === undefined && name in given ? null : value])) } as Display;
}

export default function execute({ widgets }: { widgets: Widget[] }, ctx: { now: number }) {
  for (const { id, title, query, display: { type } } of widgets) {
    if (type === "title" || !query) continue;
    try {
      compile({ query, environment: NOBODY, period: "1d" }, ctx.now);
    } catch (err) {
      throw refuse(`Widget "${id || title}" has an invalid query: ${(err as Error).message}`);
    }
  }
  const taken = new Set<string>();
  const checked = widgets.map(({ id = newId(), title, query = "", display: given, fillGaps, position }) => {
    if (taken.has(id)) throw refuse(`Duplicate widget id "${id}"`);
    taken.add(id);
    if (given.type !== "title" && !query) throw refuse("Query is required for chart widgets");
    return { id, title: title.trim(), query, display: display(given), fillGaps, position };
  });
  return { widgets: JSON.stringify(checked), firstId: checked[0]?.id ?? null };
}
