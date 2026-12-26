// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): packages/plugins/src/rbac.ts.
import type { ApiKeyCapabilityMap } from "~/internal/plugins/apiKeyCapabilities";

export type ApiKeyPreset = {
  id: string;
  label: string;
  description: string;
  /**
   * The plugin-generated, all-task scope template for this preset. The host
   * uses it only to preview the policy before creation; `prepareApiKeyPolicy`
   * remains the authorization source of truth.
   */
  scopes: string[];
  usesTaskSelection: boolean;
  limitsTasks?: boolean;
  available: boolean;
  source?: ApiKeyPresetSource;
  capabilities?: ApiKeyCapabilityMap;
};

type ApiKeyPresetSource = "organization";

/**
 * The one preset every install supports, including those with no preset
 * catalogue at all. `prepareApiKeyPolicy` takes a required `presetId`, so
 * callers that want a root-key-equivalent credential name this rather than
 * relying on a default — see the note on that method.
 */
export const FULL_ACCESS_PRESET_ID = "FULL_ACCESS";

export type ApiKeyCapabilityUsage = {
  lastUsedAt: Date | null;
  usedLevelId: string | null;
};

export type ApiKeyNarrowBlocker =
  | { kind: "tooLittleHistory"; trackedDays: number; minimumDays: number }
  | { kind: "usedOutsideCatalogue"; scopes: string[] }
  | { kind: "usedUnrestrictedRoutes" };
