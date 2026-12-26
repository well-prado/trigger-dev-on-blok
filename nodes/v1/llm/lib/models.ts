// The models the original seeds its database with, read from the same two files. There is no screen that changes them.
import { createHash } from "node:crypto";
import { modelCatalog } from "./catalog.ts";
import { defaultModelPrices } from "./prices.ts";
import { ModelPricingRegistry } from "./registry.ts";

/** The same id in every copy of the server, as nothing keeps it. */
const idOf = (name: string) => `llm_model_${BigInt(`0x${createHash("sha256").update(name).digest("hex")}`).toString(36).slice(0, 21)}`;

export const models = defaultModelPrices.map((model) => {
  const name = model.modelName.trim();
  const friendlyId = idOf(name);
  return {
    id: friendlyId,
    friendlyId,
    modelName: name,
    matchPattern: model.matchPattern,
    startDate: model.startDate ? new Date(model.startDate) : null,
    catalog: modelCatalog[model.modelName],
    pricingTiers: model.pricingTiers
      .map(({ prices, ...tier }) => ({ id: `${friendlyId}_${tier.priority}`, ...tier, prices: Object.entries(prices).map(([usageType, price]) => ({ usageType, price })) }))
      .sort((a, b) => a.priority - b.priority),
  };
});

export const registry = new ModelPricingRegistry();
// The newest first, and those of no date before them: the order in which the original tries their patterns.
registry.loadFromModels([...models].sort((a, b) => (b.startDate?.getTime() ?? Infinity) - (a.startDate?.getTime() ?? Infinity) || 0));
