// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/utils/billingMessages.ts.
export const billingMessages = {
  stagingEnvironment: "Upgrade to unlock a Staging environment for your projects.",
  previewEnvironments: "Upgrade to unlock Preview environments for your projects.",
  concurrency: "Upgrade your plan for more concurrency",
  staticIps: "Upgrade your plan to unlock static IPs",
} as const;

export type BillingMessageKey = keyof typeof billingMessages;
