// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/utils/apiKeyPrefix.ts.
import type { RuntimeEnvironmentType } from "~/data.gen";

export function apiKeyPrefix(environmentType: RuntimeEnvironmentType): string {
  switch (environmentType) {
    case "DEVELOPMENT":
      return "tr_dev_";
    case "STAGING":
      return "tr_stg_";
    case "PRODUCTION":
      return "tr_prod_";
    case "PREVIEW":
      return "tr_preview_";
  }
}

/** Stands in for an API key's secret, e.g. in env var examples: `tr_prod_sk_…` */
export function secretKeyPlaceholder(environmentType: RuntimeEnvironmentType): string {
  return `${apiKeyPrefix(environmentType)}sk_…`;
}
