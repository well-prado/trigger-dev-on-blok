// Finds models this server knows the price of, by provider and by name.
import { catalog } from "../lib/describe.ts";

type Input = { provider?: string; search?: string; limit?: number; offset?: number };

const MOST = 200;
const known = catalog();
const all = known.flatMap((group) => group.models);
const providers = known.map((group) => group.provider);

export default function execute({ provider, search = "", limit = 50, offset = 0 }: Input) {
  if (limit < 1 || limit > MOST || offset < 0) {
    throw Object.assign(new Error(`limit is a whole number from 1 to ${MOST}, and offset one from 0.`), { code: "invalid_params" });
  }
  const typed = search.trim().toLowerCase();
  const found = all.filter((model) => (!provider || model.provider === provider.toLowerCase()) && [model.modelName, model.displayId].some((name) => name.toLowerCase().includes(typed)));
  return { models: found.slice(offset, offset + limit), total: found.length, providers };
}
