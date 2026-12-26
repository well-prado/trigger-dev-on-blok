// Adds to an object, for each file it names, an address that opens it for some minutes.
import { type Ctx, store } from "../../files/lib/store";

type Input = { value: Record<string, unknown>; files: Record<string, string>; origin: string };

export default function execute({ value, files, origin }: Input, ctx: Ctx) {
  const named = Object.entries(files);
  if (!named.length) return { value };
  const { address } = store(ctx);
  return { value: { ...value, ...Object.fromEntries(named.map(([name, key]) => [name, address(origin, key, "GET")])) } };
}
