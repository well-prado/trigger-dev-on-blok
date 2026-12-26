// The times of a schedule, worked out as Trigger.dev does and with the same two libraries: the times of its cron, and how far
// each run is moved from them so that schedules at the same minute do not all start at once.
import { createHmac } from "node:crypto";
import cronParser from "cron-parser";
import cronstrue from "cronstrue";

const MINUTE_MS = 60_000;
const DAY_S = 86_400;
const PHASES = 2 ** 31;
// The default seed of the official server, so a schedule with the same ids runs at the same second.
const SEED = "trigger.dev-schedule-phase-v1";
// Zones with two names in use, of which Intl.supportedValuesOf lists one: a browser may still say Asia/Calcutta.
const BOTH_NAMES = ["Africa/Asmara", "America/Argentina/Buenos_Aires", "America/Argentina/Catamarca", "America/Argentina/Cordoba", "America/Argentina/Jujuy",
  "America/Argentina/Mendoza", "America/Atikokan", "America/Indiana/Indianapolis", "America/Kentucky/Louisville", "America/Nuuk", "Asia/Ho_Chi_Minh", "Asia/Kathmandu",
  "Asia/Kolkata", "Asia/Yangon", "Atlantic/Faroe", "Europe/Kyiv", "Pacific/Chuuk", "Pacific/Kanton", "Pacific/Pohnpei",
  "Africa/Asmera", "America/Buenos_Aires", "America/Catamarca", "America/Cordoba", "America/Jujuy", "America/Mendoza", "America/Coral_Harbour", "America/Indianapolis", "America/Louisville", "America/Godthab",
  "Asia/Saigon", "Asia/Katmandu", "Asia/Calcutta", "Asia/Rangoon", "Atlantic/Faeroe", "Europe/Kiev", "Pacific/Truk", "Pacific/Enderbury", "Pacific/Ponape"];

function known(timeZone) {
  try {
    return Boolean(new Intl.DateTimeFormat("en-US", { timeZone }));
  } catch {
    return false;
  }
}
export const TIMEZONES = [...new Set([...Intl.supportedValuesOf("timeZone"), ...BOTH_NAMES.filter(known)])].filter((name) => name !== "UTC").sort();
const zones = new Set(["UTC", ...TIMEZONES]);

function refuse(message) {
  throw Object.assign(new Error(message), { code: "invalid_schedule" });
}

function readCron(cron) {
  if (cron.split(" ").length > 5) return "CRON expressions with seconds are not allowed";
  if (cron === "") return "CRON expression is required";
  try {
    cronParser.parseExpression(cron);
    cronstrue.toString(cron);
    return null;
  } catch (error) {
    // One library throws errors and the other plain text.
    return error.message ?? String(error);
  }
}

/** "30m", "2h" or "50%" as seconds or percent. */
function readWindow(window) {
  const none = { windowSeconds: null, windowPercent: null };
  if (window === undefined || window === null) return none;
  const [, amount, unit] = /^(0|[1-9]\d*)([mh%])$/.exec(window) ?? refuse('Schedule window must be a whole duration such as "30m" or "2h", or a percentage such as "30%"');
  if (unit === "%") return Number(amount) <= 100 ? { ...none, windowPercent: Number(amount) } : refuse("Schedule window percentage cannot exceed 100%");
  const seconds = Number(amount) * (unit === "m" ? 60 : 3600);
  return seconds <= DAY_S ? { ...none, windowSeconds: seconds } : refuse("Schedule window duration cannot exceed 24 hours");
}

/** What a schedule is stored with; refuses what cannot be scheduled. */
export function readSchedule({ cron, timezone, window }, origin) {
  const wrong = readCron(cron);
  if (wrong) refuse(`Invalid cron expression: ${wrong}`);
  const zone = timezone || "UTC";
  if (!zones.has(zone)) refuse(`Invalid IANA timezone: '${zone}'. View the list of valid timezones at ${origin}/timezones`);
  return { cron, timezone: zone, description: cronstrue.toString(cron), ...readWindow(window) };
}

export function showWindow({ windowSeconds, windowPercent }) {
  if (windowPercent !== null) return `${windowPercent}%`;
  if (windowSeconds === null) return undefined;
  return windowSeconds > 0 && windowSeconds % 3600 === 0 ? `${windowSeconds / 3600}h` : `${windowSeconds / 60}m`;
}

const at = ({ cron, timezone }, ms) => cronParser.parseExpression(cron, { currentDate: new Date(ms), tz: timezone });
/** The first time after `ms`, and the last one before it. */
export const after = (schedule, ms) => at(schedule, ms).next().getTime();
export const before = (schedule, ms) => at(schedule, ms).prev().getTime();

/** When the run of `time` really starts: the same share of the window every time, and never past the next time. */
export function moved(schedule, time, following = after(schedule, time)) {
  const digest = createHmac("sha256", SEED).update(JSON.stringify(["cron-phase-v1", schedule.environmentId, schedule.key])).digest();
  const phase = digest.readUInt32BE(0) % PHASES;
  const interval = following - time;
  const { windowSeconds, windowPercent } = schedule;
  const window = windowPercent === null ? (windowSeconds ?? 0) * 1000 : Math.floor((interval * windowPercent) / 100);
  const range = Math.min(interval, Math.max(MINUTE_MS, window));
  return time + Number((BigInt(phase) * BigInt(range)) / BigInt(PHASES));
}

/** The next time to run after `from`. Of the times missed while nobody looked, only one that can still start on time is kept. */
export function next(schedule, from, now) {
  const first = after(schedule, from);
  if (moved(schedule, first) >= now) return first;
  const latest = before(schedule, now + 1);
  return latest > from && moved(schedule, latest) >= now ? latest : after(schedule, now);
}
