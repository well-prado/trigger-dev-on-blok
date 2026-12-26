// The words and the order of the causes are those of the original's runWaiting.ts (Apache 2.0, see NOTICE).
const LABELS = { startingSoon: "Starting soon", delayed: "Delayed", atLimit: "At a limit", paused: "Paused", needsDeploy: "Needs a deploy", wontStart: "Won't start" };
const QUIET_AFTER_MS = 5 * 60 * 1000;
const QUIET_AFTER_MAX_MS = 30 * 60 * 1000;
const EXTERNAL_DEPLOYMENT_WAIT_MS = 60 * 60 * 1000;
const UNIT_MS = { w: 604_800_000, d: 86_400_000, hr: 3_600_000, h: 3_600_000, m: 60_000, s: 1000 };
const ENVIRONMENTS = { DEVELOPMENT: "Development", STAGING: "Staging", PREVIEW: "Preview", PRODUCTION: "Production" };

const ms = (iso) => new Date(iso).getTime();
const after = (iso, wait) => new Date(ms(iso) + wait).toISOString();
const lengthOf = (text) => (/^(\d+(?:w|d|hr|h|m|s))+$/.test(text) ? [...text.matchAll(/(\d+)(hr|[wdhms])/g)].reduce((sum, [, n, unit]) => sum + n * UNIT_MS[unit], 0) : null);
/** Until when it may wait: its TTL, counted from when it could start. */
const deadlineOf = (ttl, from) => (ttl && lengthOf(ttl) !== null ? after(from, lengthOf(ttl)) : null);

/** `2h 30m`: the two largest units. */
function short(wait) {
  const parts = ["d", "h", "m", "s"].reduce(({ left, said }, unit) => ({ left: left % UNIT_MS[unit], said: [...said, [Math.floor(left / UNIT_MS[unit]), unit]] }), { left: wait, said: [] }).said;
  return parts.filter(([n]) => n > 0).slice(0, 2).map(([n, unit]) => n + unit).join(", ") || "0s";
}

/** Why no version here can run it, and what would start it. */
function versionReason({ statusReason, taskIdentifier, queueName, lockedVersion, externalDeploymentId, current, previousVersion }) {
  const version = lockedVersion ?? current?.version;
  const where = lockedVersion ? `version ${lockedVersion}` : version && `the current version ${version}`;
  const releasedBy = lockedVersion
    ? `It's locked to version ${lockedVersion}, so a new deploy won't start it. Replay it to run it on another version.`
    : "Starts when a deploy includes this task.";
  switch (statusReason) {
    case "EXTERNAL_DEPLOYMENT_PENDING":
      return { reason: `Waiting for deployment ${externalDeploymentId}.`, releasedBy: "Starts when that deployment finishes." };
    case "QUEUE_NOT_FOUND":
      return { reason: where ? `Queue ${queueName} isn't in ${where}.` : `Queue ${queueName} isn't in any version yet.`, releasedBy: lockedVersion ? releasedBy : "Starts when a deploy includes this queue." };
    case "NO_DEPLOYMENT":
      return { reason: lockedVersion ? `Version ${lockedVersion} can't be found in this environment.` : "No deployment in this environment yet.", releasedBy };
    default: {
      const earlier = previousVersion && previousVersion !== version ? ` It was in ${previousVersion}.` : "";
      return { reason: where ? `${taskIdentifier} isn't in ${where}.${earlier}` : "No deployment in this environment yet.", releasedBy };
    }
  }
}

function forVersion(facts, { reason }) {
  const { statusReason, lockedVersion, queueName, taskIdentifier, environment } = facts;
  if (statusReason === "EXTERNAL_DEPLOYMENT_PENDING") {
    return { group: "needsDeploy", cause: "externalDeployment", reason, startsWhen: "Starts when that deployment finishes.", actions: [], deadline: after(facts.delayUntil ?? facts.createdAt, EXTERNAL_DEPLOYMENT_WAIT_MS) };
  }
  if (lockedVersion) {
    const lacks = { QUEUE_NOT_FOUND: `doesn't have queue ${queueName}`, NO_DEPLOYMENT: "can't be found in this environment" }[statusReason] ?? `doesn't have ${taskIdentifier}`;
    return { group: "wontStart", cause: "lockedVersionMissing", reason: `Locked to ${lockedVersion}, which ${lacks}.`, startsWhen: "No deploy will start it. Replay it to run it on the current version.", actions: ["replay", "cancel"] };
  }
  const cause = statusReason === "QUEUE_NOT_FOUND" ? "queueMissing" : statusReason === "NO_DEPLOYMENT" || !facts.current ? "noDeployment" : "taskMissing";
  return { group: "needsDeploy", cause, reason, startsWhen: `Starts when a deploy includes this ${cause === "queueMissing" ? "queue" : "task"}.`, actions: [environment.type === "DEVELOPMENT" ? "runDev" : "deploy"] };
}

const said = (n) => n.toLocaleString("en-US");
const outOf = ({ running, limit }) => `${said(running)} of ${said(limit)} running`;

/** The limit that holds it, the closest to the run first, or nothing when each has room. */
function heldBy({ queueName, waiting }, name) {
  const { concurrencyKey: key, concurrencyLimit, total, limits, env, queued } = waiting;
  // No queue or key goes above the environment's own limit: only the queues together use the burst.
  const base = env.baseLimit;
  const limit = key?.limitOverride ?? concurrencyLimit;
  const holds = (cause, scope, of, capacity, reason, startsWhen) => ({
    group: "atLimit", cause, reason, startsWhen, capacity: { scope, name: of, ...capacity },
    actions: { envLimit: ["seeRunning"], namedLimit: ["openLimits"] }[cause] ?? ["changeLimit", "seeRunning"],
  });

  const pool = key ?? { running: waiting.running, queued };
  const own = { running: pool.running, limit: limit === null ? base : Math.min(limit, base), queued: pool.queued };
  if (own.running >= own.limit) {
    if (key && limit !== null) return holds("keyLimit", "key", key.key, own, `Key ${key.key} is full: ${outOf(own)}.`, "Starts when a run with this key finishes.");
    if (key) return holds("envLimit", "environment", name, own, `Key ${key.key} is at ${name}'s limit of ${said(base)} running per key.`, "Starts when a run with this key finishes.");
    if (limit === null || limit > base) return holds("envLimit", "environment", name, own, `Queue ${queueName} is at ${name}'s limit of ${said(base)} running per queue.`, "Starts when a run in this queue finishes.");
    return holds("queueLimit", "queue", queueName, own, `Queue ${queueName} is full: ${outOf(own)}.`, "Starts when a run in this queue finishes.");
  }
  if (total && total.running >= total.limit) {
    return holds("totalLimit", "total", queueName, { ...total, queued }, `Queue ${queueName} is full across every key: ${outOf(total)}.`, "Starts when any run in this queue finishes, whatever its key.");
  }
  for (const held of limits) {
    if (held.paused) return { group: "paused", cause: "namedLimitPaused", reason: `Concurrency limit ${held.name} is paused.`, startsWhen: "Starts when the limit is resumed.", actions: ["openLimits"] };
    const { perKey } = held;
    if (perKey && perKey.running >= perKey.limit) {
      const capacity = { running: perKey.running, limit: perKey.limit, queued: held.queued };
      const which = perKey.key ? ` for key ${perKey.key}` : "";
      return holds("namedLimit", "limit", held.name, capacity, `Concurrency limit ${held.name} is full${which}: ${outOf(perKey)}.`, `Starts when a run holding this limit ${perKey.key ? "with the same key " : ""}finishes.`);
    }
    if (held.total && held.total.running >= held.total.limit) {
      return holds("namedLimit", "limit", held.name, { ...held.total, queued: held.queued }, `Concurrency limit ${held.name} is full across every key: ${outOf(held.total)}.`, "Starts when any run holding this limit finishes.");
    }
  }
  if (env.running >= env.limit) {
    const reason = env.limit > base ? `${name} is full: ${said(env.running)} running, its limit of ${said(base)} plus burst.` : `${name} is full: ${outOf({ running: env.running, limit: base })}.`;
    return holds("envLimit", "environment", name, { running: env.running, limit: env.limit, queued }, reason, "Starts when a run in this environment finishes.");
  }
}

function inQueue(facts, now) {
  const { environment, queue, queueName, deployingVersion, waiting, usualWait } = facts;
  const deadline = deadlineOf(facts.ttl, facts.queuedAt ?? facts.createdAt);
  const name = environment.branchName ?? ENVIRONMENTS[environment.type];
  if (environment.paused) return { group: "paused", cause: "envPaused", reason: `${name} is paused.`, startsWhen: "Starts when the environment is resumed.", actions: ["resumeEnvironment"], deadline };
  if (environment.type === "DEVELOPMENT" && !environment.connected) {
    return { group: "needsDeploy", cause: "devDisconnected", reason: "trigger dev isn't running, so nothing can pick this run up.", startsWhen: "Starts when you run trigger dev.", actions: ["runDev"], deadline };
  }
  if (queue?.paused) return { group: "paused", cause: "queuePaused", reason: `Queue ${queueName} is paused.`, startsWhen: "Starts when the queue is resumed.", actions: ["resumeQueue"], deadline };
  const held = heldBy(facts, name);
  if (held) return { ...held, deadline };
  if (deployingVersion) {
    return { group: "startingSoon", cause: "versionDeploying", reason: `Its version ${deployingVersion.version} is still deploying.`, startsWhen: "Starts when the deploy finishes. If the deploy fails, the run fails too.", actions: ["viewDeployment"], deadline };
  }
  // A queue that is often slow is given twice what its runs usually wait.
  const quietAfter = Math.min(QUIET_AFTER_MAX_MS, Math.max(QUIET_AFTER_MS, (usualWait.p95Ms ?? 0) * 2));
  if (now - ms(facts.queuedAt ?? facts.createdAt) >= quietAfter) {
    return { group: "startingSoon", cause: "quiet", reason: "Nothing on your side is holding this run.", startsWhen: "It should start any moment. If it doesn't, check our status page.", actions: ["statusPage"], deadline };
  }
  const ahead = Math.max(0, waiting.queued - 1);
  const behind = ahead > 0 ? `, behind ${said(ahead)} other ${ahead === 1 ? "run" : "runs"}` : "";
  return { group: "startingSoon", cause: "queued", reason: `Waiting its turn in queue ${queueName}${behind}.`, startsWhen: "Starts as soon as the queue reaches it.", actions: [], deadline };
}

function causeOf(facts, version, now) {
  if (facts.status === "EXPIRED") {
    return {
      group: "wontStart", label: "Expired", cause: "externalExpired", reason: `Expired after waiting an hour for your app's deployment ${facts.externalDeploymentId}, which never arrived.`,
      startsWhen: "It won't run now. Replay it to run it on the current version.", actions: ["replay"], deadline: facts.expiredAt,
    };
  }
  if (facts.status === "PENDING_VERSION") return forVersion(facts, version);
  if (facts.status !== "DELAYED") return inQueue(facts, now);
  const waits = Math.max(0, Math.round((ms(facts.delayUntil) - ms(facts.createdAt)) / 1000) * 1000);
  return { group: "delayed", cause: "delayed", reason: `Triggered with a ${short(waits)} delay.`, startsWhen: "Starts when the delay ends.", actions: ["cancel"], deadline: deadlineOf(facts.ttl, facts.delayUntil), startsAt: facts.delayUntil };
}

export default function execute({ facts: known, waiting = null, metrics = null }, ctx) {
  if (!known) return { view: null };
  const measured = metrics?.byQueue[known.queueName];
  const usualWait = waiting && { p50Ms: measured?.p50WaitMs ?? null, p95Ms: measured?.p95WaitMs ?? null };
  const facts = { ...known, waiting, usualWait };
  const { status, statusReason, environment, queue, current, lockedVersion, externalDeploymentId } = facts;
  const key = waiting?.concurrencyKey;
  const version = ["PENDING_VERSION", "EXPIRED"].includes(status) ? versionReason(facts) : null;
  const found = causeOf(facts, version, ctx.now);
  const showsVersions = ["needsDeploy", "wontStart"].includes(found.group) && found.cause !== "externalExpired";
  return {
    view: {
      status, createdAt: facts.createdAt, environmentType: environment.type, taskIdentifier: facts.taskIdentifier,
      notStarted: { deadline: null, startsAt: null, label: LABELS[found.group], apiStatus: status === "PENDING" ? "QUEUED" : status, ...found },
      queue: { friendlyId: queue?.friendlyId ?? null, name: facts.queueName, paused: queue?.paused ?? false, queued: waiting?.queued ?? null, running: waiting?.running ?? null, limit: waiting?.concurrencyLimit ?? null },
      key: key ? { key: key.key, queued: key.queued, running: key.running, limit: key.limitOverride ?? waiting.concurrencyLimit } : null,
      total: waiting?.total ?? null, limits: waiting?.limits ?? [],
      env: { running: 0, limit: environment.limit, baseLimit: environment.limit, ...waiting?.env, paused: environment.paused, pauseSource: null },
      usualWait, deployingVersion: facts.deployingVersion, versions: showsVersions ? facts.versions : [], lockedVersion,
      pending: version && { ...version, statusReason, current, lockedVersion, externalDeploymentId }, canManageQueues: true,
    },
  };
}
