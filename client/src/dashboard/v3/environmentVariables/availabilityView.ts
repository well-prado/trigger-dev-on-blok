// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/v3/environmentVariables/availabilityView.ts.

/** "none" is only reachable in Development, for a stored "Builds only" value. */
export type AvailabilityReading = "runs-and-builds" | "runs" | "builds" | "none";

const AVAILABILITY_FILTERS = ["runs-and-builds", "runs", "builds"] as const;
export type AvailabilityFilter = (typeof AVAILABILITY_FILTERS)[number];

export const availabilityFilterLabels: Record<AvailabilityFilter, string> = {
  "runs-and-builds": "Runs & builds",
  runs: "Runs",
  builds: "Builds",
};

export const availabilityLabels: Record<AvailabilityReading, string> = {
  ...availabilityFilterLabels,
  none: "Not used in Development",
};

export function parseAvailabilityFilter(
  value: string | null | undefined
): AvailabilityFilter | undefined {
  return AVAILABILITY_FILTERS.find((filter) => filter === value);
}
