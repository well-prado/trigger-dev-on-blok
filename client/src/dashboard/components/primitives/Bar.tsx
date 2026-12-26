// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/primitives/Bar.tsx.
import { cn } from "~/utils/cn";

/** A thin horizontal bar filled to `percent`: in `color`, or a background class. */
export function Bar({
  percent,
  color,
  fillClassName,
  className = "h-1.5",
}: {
  percent: number;
  color?: string;
  fillClassName?: string;
  className?: string;
}) {
  return (
    <span className={cn("overflow-hidden rounded-full bg-background-deep", className)}>
      <span
        className={cn("block h-full rounded-full", fillClassName)}
        style={{ width: `${percent}%`, backgroundColor: color }}
      />
    </span>
  );
}
