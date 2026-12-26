// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/utils/mfaStepUp.ts.
export const MFA_STEP_UP_ACTIONS = [
  "environmentVariables",
  "accessTokens",
  "organizationSecurity",
] as const;
export type MfaStepUpAction = (typeof MFA_STEP_UP_ACTIONS)[number];

export const MFA_STEP_UP_WINDOW_MINUTES = [5, 15, 30, 60] as const;
