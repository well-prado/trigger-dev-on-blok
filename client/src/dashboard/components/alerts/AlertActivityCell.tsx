// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/alerts/AlertActivityCell.tsx.
import { ActivityBlankState, StateBarsCell } from "~/components/alerts/AlertListCells";
import type { AlertStateBucket } from "~/presenters/v3/alertListRow";

export function AlertActivityCell({ stateBuckets }: { stateBuckets?: AlertStateBucket[] }) {
  if (!stateBuckets || stateBuckets.length === 0) {
    return <ActivityBlankState />;
  }
  return <StateBarsCell buckets={stateBuckets} />;
}
