// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/alerts/alertSummaries.ts.

export function alertChartInfo(alert: {
  capabilityDescription?: string;
  conditionSummary: string;
}): string {
  return alert.capabilityDescription ?? alert.conditionSummary;
}
