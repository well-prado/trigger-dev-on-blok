// The dashboards that come with the server, as the list of dashboards tells of them, and after them the ones people
// made. Titles between widgets are left out.
import { builtInDashboard } from "../lib/built-in.ts";

const KEYS = ["overview", "llm"];

type Summary = { key: string; title: string; type: string; description?: string; widgets: { id: string; title: string; query: string; type: string }[] };

export default function execute({ custom }: { custom: Summary[] }) {
  return {
    dashboards: (KEYS.map(builtInDashboard).map(({ key, title, layout }) => ({
      key,
      title,
      type: "builtIn",
      widgets: Object.entries(layout.widgets)
        .filter(([, { display }]) => display.type !== "title")
        .map(([id, { title: name, query, display }]) => ({ id, title: name, query, type: display.type })),
    })) as Summary[]).concat(custom),
  };
}
