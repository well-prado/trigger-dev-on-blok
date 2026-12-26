import { TIMEZONES } from "../times/times.mjs";

export default function execute({ excludeUtc }) {
  return { timezones: excludeUtc ? TIMEZONES : ["UTC", ...TIMEZONES] };
}
