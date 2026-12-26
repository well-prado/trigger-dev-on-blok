import { after, moved, showWindow } from "../../schedules/times/times.mjs";
import { calculateScheduleCalendar } from "./calendar.mjs";

const MINUTE_MS = 60_000;

/** The part of the address the calendar was drawn for, written as the page writes it. */
function keyOf(query) {
  const key = new URLSearchParams();
  for (const name of ["day", "month", "view"]) if (typeof query?.[name] === "string" && query[name]) key.set(name, query[name]);
  return key.toString();
}

export default function execute({ schedule, query }, ctx) {
  const now = ctx.now ?? Date.now();
  const { windowSeconds, windowPercent, environmentId, changedAt, ...shown } = schedule;
  const s = { cron: shown.cron, timezone: shown.timezone, key: shown.deduplicationKey, windowSeconds, windowPercent, environmentId };
  // The run of a time ends its range where its window does, and never past the next time.
  const timing = (nominalAt, nextNominalAt) => {
    const gap = nextNominalAt - nominalAt;
    const window = windowPercent === null ? (windowSeconds ?? 0) * 1000 : Math.floor((gap * windowPercent) / 100);
    const range = Math.min(gap, Math.max(MINUTE_MS, window));
    return { nominalAt, effectiveAt: new Date(moved(s, nominalAt.getTime(), nextNominalAt.getTime())), rangeEndAt: new Date(nominalAt.getTime() + range) };
  };
  const calendar = calculateScheduleCalendar({
    cron: s.cron, timezone: s.timezone, runTiming: timing, active: shown.active, month: query?.month, day: query?.day, view: query?.view, now: new Date(now),
  });
  const next = shown.active ? after(s, now) : null;
  const window = showWindow(s);
  return {
    schedule: { ...shown, ...(window && { window, windowSource: "explicit" }), nextRuns: next === null ? [] : [timing(new Date(next), new Date(after(s, next)))] },
    calendar: calendar ?? null,
    calendarKey: keyOf(query),
  };
}
