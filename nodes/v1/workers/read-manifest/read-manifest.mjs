import { createHash } from "node:crypto";
import { seconds } from "../../runs/options/options.mjs";
import { readSchedule } from "../../schedules/times/times.mjs";
import { readDeclared } from "../../webhooks/lib/declared.ts";

const SOURCES = { schedule: "SCHEDULED", agent: "AGENT", sandbox: "SANDBOX", webhook: "WEBHOOK", buffer: "BUFFERED" };

/** A time of 0 asks for none ("0"); in development every run has one all the same. */
const ttl = (value, stage) => {
  if (value === 0 && stage !== "DEVELOPMENT") return { ttl: "0", ttlSeconds: null };
  if (value === undefined || value === null || value === 0) return { ttl: null, ttlSeconds: null };
  const text = typeof value === "number" ? `${value}s` : value;
  return { ttl: text, ttlSeconds: seconds(text) };
};

/** The schedule a task holds, when it is for this kind of environment. */
function scheduleOf({ schedule }, stage, origin) {
  if (!schedule || (schedule.environments?.length && !schedule.environments.includes(stage))) return null;
  return readSchedule(schedule, origin);
}

const refuse = (message) => {
  throw Object.assign(new Error(message), { code: "invalid_limits" });
};
const checkQueueName = (name, where) => {
  if (name.startsWith("limit/")) refuse(`${where}: queue names starting with "limit/" are reserved for concurrency limits.`);
};
const checkLimitName = (name) => {
  if (!/^[a-zA-Z0-9_-]{1,122}$/.test(name)) refuse(`Concurrency limit name "${name}" must be 1-122 characters using only letters, numbers, underscores and hyphens.`);
};

/** Refuses the limits no code may ask for, as Trigger.dev says it. */
function checkLimits({ tasks, queues, concurrencyLimits }) {
  for (const { name } of queues ?? []) checkQueueName(name, `Queue "${name}"`);
  for (const { name } of concurrencyLimits ?? []) checkLimitName(name);
  for (const { id, queue, gates, concurrency } of tasks) {
    if (queue?.name) checkQueueName(queue.name, `Task "${id}"`);
    for (const gate of gates ?? []) checkQueueName(gate.queue, `Task "${id}" gate "${gate.queue}"`);
    if (!concurrency) continue;
    if (typeof queue?.concurrencyLimit === "number") refuse(`Task "${id}" declares both a queue concurrencyLimit and the concurrency option; use concurrency.`);
    for (const name of concurrency.limits ?? []) checkLimitName(name);
    if (concurrency.inline && queue?.name && concurrency.limits?.length > 1) {
      refuse(`Task "${id}": an inline limit on a shared queue uses a gate slot, so at most one named limit can be combined with it.`);
    }
  }
}

/** The limits the runs of a task hold: its own when it waits in a queue of others, and the ones it names. */
function limitsOf({ id, queue, gates, concurrency }) {
  const held = (concurrency?.limits ?? []).map((name) => ({ queue: `limit/${name}` }));
  if (concurrency?.inline && queue?.name) held.unshift({ queue: `limit/task/${id}` });
  return held.length > 0 ? held : (gates ?? []);
}

/** A prompt with a mark of what makes a version of it, the same as the official server's. */
const promptOf = ({ id, description, filePath, exportName, content = "", model = null, config = null, variableSchema = null }) =>
  ({ id, description, filePath, exportName, content, model, config, variableSchema, hash: createHash("sha256").update(JSON.stringify({ content, model, config })).digest("hex").slice(0, 16) });

export default function execute({ metadata, stage, origin }) {
  checkLimits(metadata);
  const tasks = metadata.tasks.map((task) => ({
    id: task.id,
    filePath: task.filePath,
    exportName: task.exportName ?? null,
    queue: task.queue?.name ?? `task/${task.id}`,
    limits: limitsOf(task),
    retry: task.retry ?? null,
    maxDurationSeconds: task.maxDuration == null ? null : Math.max(5, Math.floor(task.maxDuration)),
    machine: task.machine?.preset ?? null,
    triggerSource: SOURCES[task.triggerSource] ?? "STANDARD",
    schedule: scheduleOf(task, stage, origin),
    buffer: task.triggerSource === "buffer" ? (task.buffer ?? null) : null,
    agent: task.agentConfig ?? null,
    description: task.description ?? null,
    payloadSchema: task.payloadSchema ?? null,
    queueConfig: task.queue ?? null,
    ...ttl(task.ttl, stage),
  }));
  const queues = new Map();
  const add = (name, type, concurrencyLimit, totalLimit, ofTask) =>
    queues.set(name, { name, type, concurrencyLimit: concurrencyLimit ?? null, totalLimit: totalLimit ?? null, ofTask });
  // A limit written with the task comes after the ones of the queues of the project, and wins.
  for (const { name, concurrencyLimit, combinedConcurrencyLimit } of metadata.queues ?? []) add(name, "NAMED", concurrencyLimit, combinedConcurrencyLimit, false);
  for (const { id, queue, concurrency } of metadata.tasks) {
    const own = concurrency?.inline;
    if (!queue?.name) {
      add(`task/${id}`, "VIRTUAL", own ? own.perKey : queue?.concurrencyLimit, own ? own.total : queue?.combinedConcurrencyLimit, Boolean(own));
      continue;
    }
    const declared = queues.get(queue.name);
    add(queue.name, "NAMED", queue.concurrencyLimit ?? declared?.concurrencyLimit, queue.combinedConcurrencyLimit ?? declared?.totalLimit, false);
    if (own) add(`limit/task/${id}`, "NAMED", own.perKey, own.total, true);
  }
  const limits = new Map((metadata.concurrencyLimits ?? []).map((limit) => [limit.name, limit]));
  // One that a task names and nobody declares is there with no limit, for a person to set.
  for (const name of metadata.tasks.flatMap(({ concurrency }) => concurrency?.limits ?? [])) if (!limits.has(name)) limits.set(name, { name });
  for (const { name, perKey, total } of limits.values()) add(`limit/${name}`, "NAMED", perKey, total, true);
  // A task with no limit of its own next to its queue must not leave one from before.
  const gone = metadata.tasks.map(({ id }) => `limit/task/${id}`).filter((name) => !queues.has(name)).map((name) => ({ name, isGone: true }));
  return { tasks: JSON.stringify(tasks), queues: JSON.stringify([...queues.values(), ...gone]), prompts: JSON.stringify((metadata.prompts ?? []).map(promptOf)), webhooks: readDeclared(metadata) };
}
