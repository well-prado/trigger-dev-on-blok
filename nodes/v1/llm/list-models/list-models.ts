// The models this server knows the price of, as the library of models shows them.
import { catalog } from "../lib/describe.ts";

const known = catalog();
const answer = {
  catalog: known,
  allProviders: known.map((group) => group.provider),
  allFeatures: [...new Set(known.flatMap((group) => group.models.flatMap((model) => model.features)))].sort(),
};

export default () => answer;
