import { readSchedule } from "../times/times.mjs";

export default function execute({ task, cron, timezone, window, externalId, origin }) {
  return { options: JSON.stringify({ task, externalId: externalId || null, ...readSchedule({ cron, timezone, window }, origin) }) };
}
