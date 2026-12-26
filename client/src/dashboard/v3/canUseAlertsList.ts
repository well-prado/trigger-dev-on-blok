// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/v3/canUseAlertsList.ts.
/**
 * The single Alerts-list gating rule: the `alertsEnabled` flag (per-org override
 * winning), or a platform admin on an install where alerts are configured. Off leaves
 * the legacy channel-list page unchanged.
 */
export function computeCanUseAlertsList(
  flagEnabled: boolean,
  isAdmin: boolean,
  alertsConfigured: boolean
): boolean {
  return flagEnabled || (isAdmin && alertsConfigured);
}
