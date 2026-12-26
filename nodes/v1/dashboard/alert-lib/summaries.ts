// From apps/webapp/app/components/alerts/{formatAlertTick,alertSummaries,limitSummary}.ts of Trigger.dev 4.9.10 (Apache-2.0); in one file, with what the server needs of them.
import { getCapability, type Condition, type LimitSignal } from "../../monitoring-alerts/lib/contracts/index.ts";

const isMs = (unit: string) => unit === "ms" || unit === "duration_ms";
const isSeconds = (unit: string) => unit === "seconds" || unit === "s";
const isPercent = (unit: string) => unit === "%" || unit === "percent";

function withSuffix(text: string, unit: string): string {
  if (unit === "rate_per_hour") return `${text}/hr`;
  const suffix = unit === "count" ? "" : unit;
  return /^[a-z]/i.test(suffix) ? `${text} ${suffix}` : `${text}${suffix}`;
}

export function formatAlertValue(value: number, unit = ""): string {
  const n = Number(value);
  if (isSeconds(unit)) return formatAlertValue(n * 1000, "ms");
  if (isMs(unit)) {
    if (Math.abs(n) < 1000) return `${+n.toFixed(3)}ms`;
    if (Math.abs(n) >= 60_000 && n % 1000 === 0) {
      const minutes = Math.floor(n / 60_000);
      const seconds = (n % 60_000) / 1000;
      return seconds ? `${minutes}m${seconds}s` : `${minutes}m`;
    }
    return `${+(n / 1000).toFixed(3)}s`;
  }
  if (isPercent(unit)) return `${+n.toFixed(4)}%`;
  return withSuffix(n.toLocaleString("en"), unit);
}

export function humanizeSeconds(seconds: number): string {
  if (seconds >= 3600 && seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds >= 60 && seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
}

export function conditionSummary(condition: Condition, unit?: string, title?: string): string {
  switch (condition.kind) {
    case "threshold":
      return `${condition.operator} ${formatAlertValue(condition.value, unit)} over ${humanizeSeconds(
        condition.windowSec
      )}`;
    case "state":
      return stateConditionSummary(condition) ?? `State: ${condition.stateKey}`;
    case "occurrence":
      return title ?? "New occurrence";
    case "absence":
      return `No activity for ${humanizeSeconds(condition.quietWindowSec)}`;
  }
}

const NOUN: Record<string, string> = {
  "limits.api": "API rate limit utilisation",
  "limits.concurrency": "Environment concurrency",
  "limits.queue": "Queue size",
  "limits.webhooks.processing": "Webhook processing concurrency",
  "limits.webhooks.env_rate": "Webhook environment rate limit",
  "limits.webhooks.endpoint_rate": "Webhook endpoint rate limit",
  "limits.webhooks.waiters": "Webhook waiters",
};

const LIMITED_PHRASE: Record<string, string> = {
  "limits.api": "requests denied",
  "limits.concurrency": "concurrency limit reached",
  "limits.webhooks.env_rate": "webhooks denied",
  "limits.webhooks.endpoint_rate": "webhooks denied",
  "limits.webhooks.waiters": "new waiters refused",
};

export function stateConditionSummary(state: {
  stateKey: string;
  compositeMode?: "any" | "all";
  components?: string[];
  signals?: LimitSignal[];
  params?: Record<string, number>;
  memberAlertIds?: string[];
}): string | undefined {
  if (state.memberAlertIds) {
    return `${state.compositeMode === "all" ? "All" : "Any"} of ${state.memberAlertIds.length} alerts`;
  }
  const cap = getCapability(state.stateKey);
  if (!cap) return undefined;
  const compositeOf = cap.binding.compositeOf;
  if (compositeOf) {
    const count = state.components?.length ?? compositeOf.length;
    if (cap.area === "health") {
      return count === compositeOf.length
        ? `All ${count} checks`
        : `${count} of ${compositeOf.length} checks`;
    }
    if (cap.area !== "limits") return undefined;
    return `${state.compositeMode === "all" ? "All" : "Any"} of ${count} limits`;
  }
  const supported = cap.supportedSignals;
  if (!supported) return undefined;
  const signals = state.signals ?? supported;
  const noun = NOUN[state.stateKey] ?? cap.title;
  const pct =
    state.params?.utilisationPct ??
    cap.binding.params?.find((p) => p.key === "utilisationPct")?.default;
  const parts = [
    signals.includes("approaching") ? `${noun} ≥ ${pct}%` : undefined,
    signals.includes("limited") ? LIMITED_PHRASE[state.stateKey] : undefined,
  ].filter(Boolean);
  if (parts.length === 2) return parts.join(" or ");
  if (parts.length === 1 && signals.includes("limited") && !signals.includes("approaching")) {
    return `${noun}: ${parts[0]}`;
  }
  return parts[0];
}

const SHORT_TITLE: Record<string, string> = {
  "limits.api": "API rate limit",
  "limits.concurrency": "Environment concurrency",
  "limits.queue": "Queue size",
  "limits.webhooks.processing": "Webhook processing",
  "limits.webhooks.env_rate": "Webhook ingress",
  "limits.webhooks.endpoint_rate": "Webhook endpoint",
  "limits.webhooks.waiters": "Webhook waiters",
};

const HEALTH_SHORT: Record<string, string> = {
  "health.flow": "Flow",
  "health.execution": "Execution",
  "health.liveness": "Liveness",
};

export function limitScopeLabel(capabilityKey: string, components?: string[]): string | undefined {
  const cap = getCapability(capabilityKey);
  if (cap?.area === "health") {
    const parts = cap.binding.compositeOf;
    const picked = parts && components?.filter((key) => parts.includes(key));
    return parts && picked?.length && picked.length < parts.length
      ? picked.map((key) => HEALTH_SHORT[key] ?? key).join(" + ")
      : undefined;
  }
  if (cap?.area !== "limits") return undefined;
  const parts = cap.binding.compositeOf;
  if (!parts) return SHORT_TITLE[capabilityKey] ?? cap.title;
  const picked = components?.length ? parts.filter((key) => components.includes(key)) : parts;
  return picked.length === parts.length
    ? "All limits"
    : picked.map((key) => SHORT_TITLE[key] ?? key).join(", ");
}
