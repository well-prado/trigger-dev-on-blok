// Adapted from Trigger.dev 4.9.10 (Apache-2.0): apps/webapp/app/presenters/v3/ModelRegistryPresenter.server.ts
// What the screens tell of a model. The catalog names the provider of every model but the few a guess from the name covers.
import { modelCatalog } from "./catalog.ts";
import { models } from "./models.ts";

type Model = (typeof models)[number];
type Variant = { friendlyId: string; modelName: string; displayId: string; releaseDate: string | null };
export type Item = Variant & {
  provider: string; description: string | null; contextWindow: number | null; maxOutputTokens: number | null;
  features: string[]; inputPrice: number | null; outputPrice: number | null; variants: Variant[];
};

const PROVIDERS: [RegExp, string][] = [
  [/^(gpt-|o[1-9]|chatgpt|davinci|babbage|curie|ada|text-embedding|text-davinci|text-ada|text-babbage|text-curie|ft:)/, "openai"],
  [/^claude-/, "anthropic"],
  [/^(gemini-|palm-|text-bison|chat-bison|code-bison|codechat-bison|text-unicorn|textembedding-gecko)/, "google"],
  [/^(llama|code-llama|codellama)/, "meta"],
  [/^(mistral|mixtral|codestral|pixtral|ministral)/, "mistral"],
  [/^grok/, "xai"],
  [/^deepseek/, "deepseek"],
  [/^(command|embed-|rerank-)/, "cohere"],
  [/^(jamba|j2-)/, "ai21"],
  [/^(amazon\.|titan)/, "amazon"],
  [/^qwen/, "qwen"],
  [/^(pplx-|sonar-)/, "perplexity"],
  [/^nous-/, "nous"],
];
const providerOf = (name: string) => PROVIDERS.find(([pattern]) => pattern.test(name))?.[1] ?? (name.includes("/") ? name.split("/")[0]! : "unknown");

/** The providers shown first, in this order; the others follow by name. */
const FIRST = ["anthropic", "openai", "google", "xai", "meta", "mistral", "deepseek"];
const rank = (provider: string) => (FIRST.includes(provider) ? FIRST.indexOf(provider) : FIRST.length);

export function describe(model: Model): Item {
  const known = model.catalog;
  const provider = known?.provider ?? providerOf(model.modelName.toLowerCase());
  const flags = modelCatalog[model.modelName];
  const tier = model.pricingTiers.find((one) => one.isDefault) ?? model.pricingTiers[0];
  const price = (kind: string) => tier?.prices.find((one) => one.usageType === kind)?.price ?? null;
  return {
    friendlyId: model.friendlyId,
    modelName: model.modelName,
    provider,
    displayId: `${provider}:${model.modelName}`,
    description: known?.description ?? null,
    contextWindow: known?.contextWindow ?? null,
    maxOutputTokens: known?.maxOutputTokens ?? null,
    features: [...new Set([
      ...(known?.capabilities ?? []),
      ...(flags?.supportsStructuredOutput ? ["structured_output"] : []),
      ...(flags?.supportsParallelToolCalls ? ["parallel_tool_calls"] : []),
      ...(flags?.supportsStreamingToolCalls ? ["streaming_tool_calls"] : []),
    ])],
    inputPrice: price("input"),
    outputPrice: price("output"),
    releaseDate: model.startDate?.toISOString().slice(0, 10) ?? null,
    variants: [],
  };
}

const newest = (a: Item, b: Item) =>
  !a.releaseDate && !b.releaseDate ? a.modelName.localeCompare(b.modelName) : !a.releaseDate ? 1 : !b.releaseDate ? -1 : b.releaseDate.localeCompare(a.releaseDate);

/** One card for each family of models: the one the dated ones are named after, else the latest. */
function card(family: { item: Item; base: string | null }[]): Item {
  const main = family.find((one) => !one.base) ?? family.find((one) => one.item.modelName.endsWith("-latest")) ?? family.toSorted((a, b) => newest(a.item, b.item))[0]!;
  const others = family.filter((one) => one !== main).map((one) => one.item).sort(newest);
  return { ...main.item, variants: others.map(({ friendlyId, modelName, displayId, releaseDate }) => ({ friendlyId, modelName, displayId, releaseDate })) };
}

/** As the original's database orders names: a dash does not count. */
const byName = new Intl.Collator("en", { ignorePunctuation: true });

/** The models that are not retired, by provider, the newest first. */
export function catalog(): { provider: string; models: Item[] }[] {
  const shown = models.filter((model) => !model.catalog?.isHidden).sort((a, b) => byName.compare(a.modelName, b.modelName));
  // "3.5" and "3-5" are one family.
  const families = Map.groupBy(shown.map((model) => ({ item: describe(model), base: model.catalog?.baseModelName ?? null })), ({ item, base }) => (base ?? item.modelName).replace(/(\d)\.(\d)/g, "$1-$2"));
  const providers = Map.groupBy([...families.values()].map(card), (item) => item.provider);
  return [...providers].map(([provider, items]) => ({ provider, models: items.sort(newest) })).sort((a, b) => rank(a.provider) - rank(b.provider) || a.provider.localeCompare(b.provider));
}
