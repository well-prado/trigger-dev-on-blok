// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/logs/LogLevel.tsx.
import type { LogEntry } from "~/data.gen";
import { cn } from "~/utils/cn";
import { getLevelColor } from "~/utils/logUtils";

export function LogLevel({ level }: { level: LogEntry["level"] }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded border px-1 py-0.5 text-xxs font-medium uppercase tracking-wider",
        getLevelColor(level)
      )}
    >
      {level}
    </span>
  );
}
