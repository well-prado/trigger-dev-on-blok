// Schedules: made through the API or written in the code, and the runs they start.
import { expect, test } from "bun:test";
import { startWorker, type Answer, type Task } from "./worker.ts";

const it = (name: string, body: () => Promise<void>, ms = 40_000) => test.concurrent(name, body, ms);
const BASE = "/api/v1/schedules";
const daily: Task = { id: "daily", triggerSource: "schedule" };
const plain: Task = { id: "plain" };
const start = async (tasks: Task[] = [daily, plain]) => {
  const w = await startWorker(tasks);
  const api = (method: string, path = "", body?: unknown) => w.call(method, BASE + path, body);
  const make = (more: object = {}) => api("POST", "", { task: "daily", cron: "0 9 * * 1", deduplicationKey: crypto.randomUUID(), ...more });
  return Object.assign(w, { api, make });
};
const refused = ({ status, body }: Answer) => ({ status, error: body.error });
const inZone = (at: string, timeZone: string) => new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(at));

it("a schedule reads back as it was made", async () => {
  const w = await start();
  const made = await w.make({ timezone: "America/Sao_Paulo", externalId: "acme", deduplicationKey: "weekly" });
  const { id, nextRun, nextRunEffectiveAt } = made.body;
  expect(id).toMatch(/^sched_/);
  expect(made).toMatchObject({
    status: 200,
    body: {
      type: "IMPERATIVE", task: "daily", active: true, deduplicationKey: "weekly", externalId: "acme", timezone: "America/Sao_Paulo",
      generator: { type: "CRON", expression: "0 9 * * 1", description: "At 09:00 AM, only on Monday" },
      environments: [{ type: "DEVELOPMENT" }],
    },
  });
  expect(inZone(nextRun, "America/Sao_Paulo")).toBe("Mon 09:00");
  const late = Date.parse(nextRunEffectiveAt) - Date.parse(nextRun);
  expect(late).toBeGreaterThanOrEqual(0);
  expect(late).toBeLessThan(60_000);
  const read = (await w.api("GET", `/${id}`)).body;
  expect(read).toMatchObject({ id, nextRun, nextRunEffectiveAt, externalId: "acme" });
  expect(read.window).toBeUndefined();
  // Its key names it too.
  expect((await w.api("GET", "/weekly")).body.id).toBe(id);
  expect(await w.api("DELETE", "/weekly")).toEqual({ status: 200, body: { id } });
});

it("the same key changes the schedule it made, and what is left out goes back to its default", async () => {
  const w = await start();
  const first = await w.make({ deduplicationKey: "k", timezone: "Asia/Tokyo", externalId: "acme", window: "30m" });
  expect(first.body).toMatchObject({ window: "30m", timezone: "Asia/Tokyo" });
  const second = await w.make({ deduplicationKey: "k", cron: "*/5 * * * *" });
  expect(second.body).toMatchObject({ id: first.body.id, timezone: "UTC", generator: { expression: "*/5 * * * *", description: "Every 5 minutes" } });
  expect(second.body.externalId).toBeUndefined();
  expect(second.body.window).toBeUndefined();
  expect((await w.api("GET")).body.pagination).toEqual({ currentPage: 1, totalPages: 1, count: 1 });
});

it("a schedule is changed by its id, and a change to an unknown one makes a new one", async () => {
  const w = await start();
  const { body } = await w.make({ deduplicationKey: "k" });
  const put = (id: string) => w.api("PUT", `/${id}`, { task: "daily", cron: "0 0 1 * *", window: "50%" });
  expect(await put(body.id)).toMatchObject({ status: 200, body: { id: body.id, deduplicationKey: "k", window: "50%", generator: { expression: "0 0 1 * *" } } });
  const other = await put("sched_unknown");
  expect(other.status).toBe(200);
  expect(other.body.id).not.toBe(body.id);
  expect(other.body.deduplicationKey).toBeUndefined();
});

it("a paused schedule has no next run, and an active one has", async () => {
  const w = await start();
  const { id } = (await w.make()).body;
  expect(await w.api("POST", `/${id}/deactivate`)).toMatchObject({ status: 200, body: { id, active: false, nextRun: null, nextRunEffectiveAt: null } });
  expect((await w.api("GET")).body.data[0]).toMatchObject({ id, active: false });
  expect(await w.api("POST", `/${id}/activate`)).toMatchObject({ status: 200, body: { id, active: true } });
  expect((await w.api("GET", `/${id}`)).body.nextRun).toBeString();
  const paused = await w.make({ active: false });
  expect(paused.body.active).toBe(false);
});

it("a deleted schedule is gone", async () => {
  const w = await start();
  const { id } = (await w.make()).body;
  expect(await w.api("DELETE", `/${id}`)).toEqual({ status: 200, body: { id } });
  const gone = { status: 404, error: "Schedule not found" };
  for (const [method, path] of [["GET", ""], ["DELETE", ""], ["POST", "/activate"], ["POST", "/deactivate"]] as const) {
    expect(refused(await w.api(method, `/${id}${path}`))).toEqual(gone);
  }
});

it("schedules are listed newest first, a page at a time", async () => {
  const w = await start();
  const ids: string[] = [];
  for (let i = 0; i < 3; i += 1) ids.unshift((await w.make()).body.id);
  const page = (query: string) => w.api("GET", query).then(({ body }) => ({ ids: body.data.map((s: { id: string }) => s.id), ...body.pagination }));
  expect(await page("")).toEqual({ ids, currentPage: 1, totalPages: 1, count: 3 });
  expect(await page("?page=2&perPage=2")).toEqual({ ids: ids.slice(2), currentPage: 2, totalPages: 2, count: 3 });
  expect((await w.api("GET", "?page=0")).status).toBe(400);
});

it("what cannot be scheduled is refused, with the reason", async () => {
  const w = await start();
  const cases: [object, string | RegExp][] = [
    [{ cron: "* * * * * *" }, "Invalid cron expression: CRON expressions with seconds are not allowed"],
    [{ cron: "" }, "Invalid cron expression: CRON expression is required"],
    [{ cron: "61 * * * *" }, /^Invalid cron expression: Constraint error/],
    [{ timezone: "Mars/Olympus" }, /^Invalid IANA timezone: 'Mars\/Olympus'\. View the list of valid timezones at http.*\/timezones$/],
    [{ timezone: "asia/tokyo" }, /^Invalid IANA timezone/],
    [{ task: "nope" }, "Task with identifier nope not found in project."],
    [{ task: "plain" }, "Task with identifier plain is not a scheduled task."],
  ];
  for (const [more, message] of cases) {
    const answer = refused(await w.make(more));
    expect(answer.status).toBe(422);
    if (typeof message === "string") expect(answer.error).toBe(message);
    else expect(answer.error).toMatch(message);
  }
  expect((await w.api("POST", "", { task: "daily" })).status).toBe(400);
  for (const window of ["90s", "25h", "101%"]) expect((await w.make({ window })).status).toBe(400);
  await w.make({ deduplicationKey: "taken" });
  expect(refused(await w.make({ deduplicationKey: "taken", createOnly: true }))).toEqual({ status: 409, error: "A schedule with this deduplication key already exists" });
});

it("a schedule written in the code follows the code", async () => {
  const at = (cron: string, more: object = {}): Task => ({ id: "daily", triggerSource: "schedule", schedule: { cron, timezone: "UTC", ...more } });
  const w = await start([at("0 9 * * *")]);
  const list = async () => (await w.api("GET")).body.data;
  const [made] = await list();
  expect(made).toMatchObject({ type: "DECLARATIVE", task: "daily", active: true, generator: { expression: "0 9 * * *", description: "At 09:00 AM" } });
  expect(made.deduplicationKey).toBeUndefined();
  await w.register([at("0 10 * * *", { timezone: "Asia/Tokyo" })]);
  expect(await list()).toMatchObject([{ id: made.id, timezone: "Asia/Tokyo", generator: { expression: "0 10 * * *" } }]);
  expect(refused(await w.api("PUT", `/${made.id}`, { task: "daily", cron: "0 0 * * *" }))).toEqual({ status: 422, error: "Cannot update a declarative schedule" });
  await w.register([at("0 10 * * *", { environments: ["PRODUCTION"] })]);
  expect(await list()).toEqual([]);
});

it("code with a wrong cron is refused", async () => {
  const w = await start();
  expect(w.register([{ ...daily, schedule: { cron: "0 25 * * *", timezone: "UTC" } }])).rejects.toThrow(/Invalid cron expression/);
});

it("every minute, a schedule starts one run that knows its times", async () => {
  const w = await start([{ ...daily, schedule: { cron: "* * * * *", timezone: "America/New_York" } }]);
  void w.connect(260_000).catch(() => {});
  const [{ id: schedule }] = (await w.api("GET")).body.data;
  const taken = await w.takeOne("daily", 150_000);
  const id = taken.run.friendlyId;
  const started = await w.start(id, taken.snapshot.friendlyId);
  expect(started.body.execution.run.payloadType).toBe("application/super+json");
  await w.done(id, started.body.snapshot.friendlyId);
  const run = await w.read(id);
  expect(run).toMatchObject({ taskIdentifier: "daily", isTest: false, triggerFunction: "trigger", schedule: { id: schedule, generator: { type: "CRON", expression: "* * * * *", description: "Every minute" } } });
  const listed = () => w.call("GET", `/api/v1/runs?filter[schedule]=${schedule}`).then(({ body }) => body.data.map((r: { id: string }) => r.id));
  expect(await w.until(listed, (ids) => ids.length > 0)).toEqual([id]);
  const { payload } = run;
  expect(payload).toMatchObject({ scheduleId: schedule, type: "DECLARATIVE", timezone: "America/New_York", timestamp: run.createdAt });
  expect(payload.externalId ?? null).toBeNull();
  expect(payload.lastTimestamp ?? null).toBeNull();
  const minutes = [payload.timestamp, ...payload.upcoming].map((at: string) => Date.parse(at));
  expect(minutes.length).toBe(11);
  for (const [i, at] of minutes.entries()) expect(at).toBe(minutes[0]! + i * 60_000);
  expect(minutes[0]! % 60_000).toBe(0);
  const second = await w.takeOne("daily", 100_000);
  const next = (await w.read(second.run.friendlyId)).payload;
  expect([next.lastTimestamp, next.timestamp]).toEqual([payload.timestamp, payload.upcoming[0]]);
}, 260_000);

it("the names of the timezones are listed", async () => {
  const w = await start([]);
  const { timezones } = (await w.call("GET", "/api/v1/timezones")).body;
  expect(timezones[0]).toBe("UTC");
  expect(timezones).toContain("America/Sao_Paulo");
  expect(timezones).toContain("Asia/Kolkata");
  expect((await w.call("GET", "/api/v1/timezones?excludeUtc=true")).body.timezones).not.toContain("UTC");
});
