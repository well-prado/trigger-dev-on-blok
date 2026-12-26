// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): internal-packages/alert-contracts/src/composite.ts.
import type { AlertCapability, CapabilityParam } from "~/internal/alert-contracts/schemas";

export function paramsForComponents(
  capability: AlertCapability,
  components: string[]
): CapabilityParam[] {
  return (capability.binding.params ?? []).filter(
    (p) => !p.component || components.includes(p.component)
  );
}
