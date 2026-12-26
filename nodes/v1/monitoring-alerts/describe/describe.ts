import { listCapabilities } from "../lib/contracts/index.ts";

export default async function execute({ area }: { area?: string | null }) {
  return { body: JSON.stringify({ capabilities: listCapabilities({ area: area ?? undefined, surface: "mcp" }) }) };
}
