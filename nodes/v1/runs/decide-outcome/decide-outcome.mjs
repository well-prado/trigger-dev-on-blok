import { errorOf, isOutOfMemory, looksUpRetry, mayRetry, statusOf } from "./errors.mjs";

const MAX_ATTEMPTS = 250;
// A longer wait frees the process: the run goes back to its queue.
const LONG_DELAY_MS = 30_000;
const RETRY = { maxAttempts: 3, factor: 2, minTimeoutInMs: 1_000, maxTimeoutInMs: 60_000, randomize: true };

function delayOf(settings, attempt) {
  const { factor, minTimeoutInMs, maxTimeoutInMs, randomize } = { ...RETRY, ...settings };
  const random = randomize ? Math.random() + 1 : 1;
  return Math.round(Math.min(maxTimeoutInMs, random * minTimeoutInMs * factor ** (attempt - 1)));
}

/** When a failed attempt is tried again, and where; null when it is not. */
function retryOf(completion, error, { attempt, maxAttempts, machine, settings, now }) {
  if (attempt >= MAX_ATTEMPTS) return null;
  if (isOutOfMemory(error)) {
    const larger = settings?.outOfMemory?.machine;
    return larger && larger !== machine ? { queued: true, at: now, machine: larger } : null;
  }
  if (!mayRetry(error) || attempt >= maxAttempts) return null;
  if (completion.retry) return { queued: completion.retry.delay >= LONG_DELAY_MS, at: completion.retry.timestamp };
  return looksUpRetry(error) && settings ? { queued: true, at: now + delayOf(settings, attempt) } : null;
}

export default function execute({ completion, executionStatus, environmentType, retry, attempt, maxAttempts, machine }, ctx) {
  const base = { status: null, output: null, outputType: null, error: null, lostError: null, readyAt: null, machine: null, durationMs: Math.max(0, Math.round(completion.usage?.durationMs ?? 0)) };
  const finished = { ...base, next: "FINISHED", attemptStatus: "RUN_FINISHED" };
  if (executionStatus === "PENDING_CANCEL") return { ...finished, status: "CANCELED", note: "Run was cancelled" };
  if (completion.ok) {
    return { ...finished, status: "COMPLETED", note: "Task completed successfully", output: completion.output?.replaceAll("\0", "") ?? null, outputType: completion.outputType ?? "application/json" };
  }
  const error = errorOf(completion.error);
  const text = JSON.stringify(error);
  const now = ctx.now ?? Date.now();
  const again = retryOf(completion, error, { attempt, maxAttempts, machine, settings: retry === null ? null : JSON.parse(retry), now });
  if (!again) return { ...finished, status: statusOf(error, environmentType), note: "Run failed", error: text };
  const readyAt = new Date(again.at).toISOString();
  // A process killed for its memory never ended its spans: the trace takes the end from this error.
  const lostError = isOutOfMemory(error) ? text : null;
  return again.queued
    ? { ...base, lostError, next: "QUEUED", attemptStatus: "RETRY_QUEUED", note: "Attempt failed, the run was queued again", readyAt, machine: again.machine ?? null }
    : { ...base, next: "EXECUTING", attemptStatus: "RETRY_IMMEDIATELY", note: "Attempt failed with a short delay, starting a new attempt", readyAt };
}
