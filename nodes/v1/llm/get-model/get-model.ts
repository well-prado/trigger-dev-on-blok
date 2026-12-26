// One model this server knows the price of, with its prices.
import { describe } from "../lib/describe.ts";
import { models } from "../lib/models.ts";

export default function execute({ id }: { id: string }) {
  const model = models.find((one) => one.friendlyId === id);
  if (!model) throw Object.assign(new Error("Model not found"), { code: "not_found" });
  return {
    model: {
      ...describe(model),
      matchPattern: model.matchPattern,
      source: "default",
      pricingTiers: model.pricingTiers.map(({ name, isDefault, prices }) => ({ name, isDefault, prices: Object.fromEntries(prices.map(({ usageType, price }) => [usageType, price])) })),
    },
  };
}
