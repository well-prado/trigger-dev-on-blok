// One of the dashboards that come with the server, whole. The one of queues belongs to a screen the original keeps behind a flag.
import { builtInDashboard } from "../lib/built-in.ts";

const KEYS = ["overview", "llm"];

export default function execute({ key }: { key: string }) {
  if (!KEYS.includes(key)) throw Object.assign(new Error(`No built-in dashboard "${key}"`), { code: "not_found" });
  const { title, layout, filters = ["tasks", "queues"] } = builtInDashboard(key);
  return { key, title, layout, filters };
}
