// The samples of what providers send: which there are, or one of them.
import { providers, samples } from "../lib/samples.json";

type Sample = { provider: string; providerLabel: string; eventType: string; name: string; body: unknown; extraHeaders?: Record<string, string> };

const all = samples as unknown as Sample[];
const list = { kind: "manifest", providers, samples: all.map(({ body, extraHeaders, ...said }) => said) };

export default function execute({ provider, eventType }: { provider?: string | null; eventType?: string | null }) {
  if (!provider || !eventType) return list;
  const sample = all.find((one) => one.provider === provider && one.eventType === eventType);
  if (!sample) throw Object.assign(new Error("Sample not found"), { code: "not_found" });
  return { kind: "body", body: JSON.stringify(sample.body, null, 2), extraHeaders: sample.extraHeaders };
}
