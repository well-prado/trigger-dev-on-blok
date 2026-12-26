// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/primitives/LazyCalendar.tsx.
import type { CalendarProps } from "~/components/primitives/Calendar";
import { LazyLoad, lazyWithRetry } from "~/components/primitives/LazyLoad";
import { Spinner } from "~/components/primitives/Spinner";

// react-day-picker only matters once a date popover opens, so the calendar loads on demand
// (preloaded when the trigger is hovered or focused) instead of with every filtered list page.
const loadCalendar = () => import("~/components/primitives/Calendar");
const Calendar = lazyWithRetry(() =>
  loadCalendar().then((module) => ({ default: module.Calendar }))
);

export function preloadCalendar() {
  void loadCalendar();
}

export function LazyCalendar(props: CalendarProps) {
  return (
    <LazyLoad
      fallback={
        <div className="flex h-[21rem] w-[15.5rem] items-center justify-center">
          <Spinner />
        </div>
      }
    >
      <Calendar {...props} />
    </LazyLoad>
  );
}
