import { querySchemas } from "../../trql/lib/tables.ts";
import { parseTSQLSelect, validateQuery } from "../../trql/lib/tsql/index.ts";

type Answer = { explanation: string; query: string | null; period: string | null; from: string | null; to: string | null };

function problemOf(query: string) {
  try {
    const { valid, issues } = validateQuery(parseTSQLSelect(query), querySchemas);
    return valid ? null : issues.map(({ message }) => message).join("; ") || "Query validation failed";
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

const moment = (said: string | null) => (said && !Number.isNaN(Date.parse(said)) ? new Date(said).toISOString() : undefined);

/** The time of the question for the page's own filter, when the model gave one the page can read. */
function timeOf({ period, from, to }: Answer) {
  if (period && /^\d{1,4}[smhdw]$/.test(period)) return { period };
  const [since, until] = [moment(from), moment(to)];
  return since || until ? { from: since, to: until } : undefined;
}

export default function execute({ answers }: { answers: (Answer | null)[] }) {
  const last = answers.findLast((answer) => answer !== null);
  const query = last?.query?.trim().replace(/;$/, "");
  const problem = query ? problemOf(query) : null;
  const filter = last && query && !problem ? timeOf(last) : undefined;
  const events = [
    ...(last ? [{ type: "thinking", content: query ? `${last.explanation}\n\n\`\`\`sql\n${query}\n\`\`\`` : last.explanation }] : []),
    ...(filter ? [{ type: "time_filter", filter }] : []),
    query && !problem ? { type: "result", success: true, query, timeFilter: filter } : { type: "result", success: false, error: problem ?? (last?.explanation.slice(0, 300) || "Could not generate a valid query") },
  ];
  return { problem, events: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") };
}
