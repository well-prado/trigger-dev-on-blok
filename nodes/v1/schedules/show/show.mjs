import { after, moved, showWindow } from "../times/times.mjs";

const iso = (ms) => new Date(ms).toISOString();

export default function execute({ schedules }, ctx) {
  const now = ctx.now ?? Date.now();
  return {
    schedules: JSON.parse(schedules).map((s) => {
      const time = s.active ? after(s, now) : null;
      const window = showWindow(s);
      return {
        id: s.id,
        type: s.type,
        task: s.task,
        active: s.active,
        generator: { type: "CRON", expression: s.cron, description: s.description },
        timezone: s.timezone,
        ...(window && { window }),
        ...(s.externalId && { externalId: s.externalId }),
        ...(s.ownKey && { deduplicationKey: s.key }),
        environments: s.environments,
        nextRun: time && iso(time),
        nextRunEffectiveAt: time && iso(moved(s, time)),
      };
    }),
  };
}
