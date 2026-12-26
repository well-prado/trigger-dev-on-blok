import { after, before, moved, showWindow } from "../../schedules/times/times.mjs";

const iso = (ms) => (ms ? new Date(ms).toISOString() : undefined);

/** The last start since the schedule was made or changed; the pages say "last run" from the cron, as the original does. */
function lastStart(s, now) {
  let time = before(s, now + 1);
  if (moved(s, time) > now) time = before(s, time);
  const start = moved(s, time);
  return start > s.changedAt ? start : undefined;
}

export default function execute({ page, list }, ctx) {
  const now = ctx.now ?? Date.now();
  const schedules = list.schedules.map(({ windowSeconds, windowPercent, environmentId, changedAt, ...shown }) => {
    const s = { cron: shown.cron, timezone: shown.timezone, key: shown.deduplicationKey, windowSeconds, windowPercent, environmentId, changedAt };
    const next = after(s, now);
    const window = showWindow(s);
    return {
      ...shown,
      ...(window && { window, windowSource: "explicit" }),
      nextRun: iso(next),
      nextRunEffectiveAt: iso(moved(s, next)),
      ...(shown.active && { lastRun: iso(lastStart(s, now)) }),
    };
  });
  return { page: { ...page, scheduleList: { ...list, schedules } } };
}
