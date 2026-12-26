import { type Ctx, type Method, store } from "../lib/store";

export default function execute({ key, method, origin }: { key: string; method: Method; origin: string }, ctx: Ctx) {
  return { url: store(ctx).address(origin, key, method) };
}
