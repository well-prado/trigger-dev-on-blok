// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/assets/icons/ScheduleIcon.tsx.
import { CalendarDaysIcon } from "@heroicons/react/24/solid";
import { cn } from "~/utils/cn";

export function ScheduleIcon({ className }: { className?: string }) {
  return <CalendarDaysIcon className={cn("text-sky-500", className)} />;
}
