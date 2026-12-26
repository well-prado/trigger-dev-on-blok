import { randomUUID } from "node:crypto";
import { after, before, moved, next } from "../times/times.mjs";

const UPCOMING = 10;
const iso = (ms) => (ms === null ? null : new Date(ms).toISOString());

/** The payload as the SDK packs it (superjson): dates are text, and `meta` says where they are. */
function pack(schedule, upcoming) {
  const { scheduleId, type, externalId, timezone, nextAt, lastAt } = schedule;
  const values = { timestamp: ["Date"], lastTimestamp: [lastAt === null ? "undefined" : "Date"], ...(externalId === null && { externalId: ["undefined"] }) };
  for (const i of upcoming.keys()) values[`upcoming.${i}`] = ["Date"];
  const json = { scheduleId, type, timestamp: iso(nextAt), lastTimestamp: iso(lastAt), externalId, timezone, upcoming: upcoming.map(iso) };
  return JSON.stringify({ json, meta: { values } });
}

function startRun(schedule, first) {
  const upcoming = [first];
  while (upcoming.length < UPCOMING) upcoming.push(after(schedule, upcoming.at(-1)));
  return {
    index: 0,
    id: `run_${randomUUID().replaceAll("-", "")}`,
    task: schedule.task,
    scheduleId: schedule.scheduleId,
    payload: pack(schedule, upcoming),
    payloadType: "application/super+json",
    metadataType: "application/json",
    tags: [],
    priorityMs: 0,
    isTest: false,
    createdAt: iso(schedule.nextAt),
    readyAt: iso(schedule.dueAt),
  };
}

/** The run to start now, if its time came, and the next time. */
function plan(schedule) {
  const { id, revision, environmentId, now, nextAt, gone } = schedule;
  if (gone) return { id, revision, environmentId, nextAt: null, dueAt: null, lastAt: iso(schedule.lastAt), run: null };
  const time = next(schedule, nextAt ?? schedule.plannedFrom, now);
  const run = nextAt !== null && schedule.starts ? startRun(schedule, time) : null;
  // A new schedule had no time before; one whose cron changed counts the times of the new cron.
  const previous = nextAt === null ? before(schedule, now) : 0;
  const lastAt = run ? nextAt : previous > schedule.createdAt ? previous : schedule.lastAt;
  return { id, revision, environmentId, nextAt: iso(time), dueAt: iso(moved(schedule, time)), lastAt: iso(lastAt), run };
}

export default async function execute({ most }, ctx) {
  const { rows } = await ctx.sql("SELECT CAST(due_schedules(CAST($1 AS integer)) AS text) AS due", [most]);
  const due = JSON.parse(rows[0].due);
  if (due.length === 0) return { advanced: 0 };
  const moved = await ctx.sql("SELECT advance_schedules(CAST($1 AS jsonb)) AS advanced", [JSON.stringify(due.map(plan))]);
  return { advanced: moved.rows[0].advanced };
}
