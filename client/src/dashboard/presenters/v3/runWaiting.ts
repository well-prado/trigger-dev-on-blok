// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/presenters/v3/runWaiting.ts.
import type { PendingVersionView, RunQueueWaiting } from "~/data.gen";

// Why a run hasn't started, in one place, so every part of the dashboard says the same thing.
// Six groups, named for what the user should do; the API status stays in a tooltip.
export type NotStartedGroup =
  | "startingSoon"
  | "delayed"
  | "atLimit"
  | "paused"
  | "needsDeploy"
  | "wontStart";

/** The specific cause inside a group. */
type NotStartedCause =
  | "queued"
  | "versionDeploying"
  | "quiet"
  | "delayed"
  | "debounced"
  | "queuePaused"
  | "envPaused"
  | "billingPaused"
  | "adminPaused"
  | "queueLimit"
  | "keyLimit"
  | "totalLimit"
  | "envLimit"
  | "namedLimit"
  | "namedLimitPaused"
  | "devDisconnected"
  | "taskMissing"
  | "queueMissing"
  | "noDeployment"
  | "externalDeployment"
  | "lockedVersionMissing"
  | "externalExpired";

export type NotStartedAction =
  | "resumeQueue"
  | "resumeEnvironment"
  | "billingLimits"
  | "contactUs"
  | "changeLimit"
  | "openLimits"
  | "seeRunning"
  | "deploy"
  | "runDev"
  | "replay"
  | "cancel"
  | "statusPage"
  | "viewDeployment";

export type NotStarted = {
  group: NotStartedGroup;
  label: string;
  cause: NotStartedCause;
  /** Why it hasn't started, one plain sentence. */
  reason: string;
  /** What starts it, one sentence. */
  startsWhen: string;
  /** In order of importance; the first is the main one. */
  actions: NotStartedAction[];
  /** When the run expires if it still hasn't started (TTL, dev default, external deploy wait). */
  deadline: Date | null;
  /** When a delayed run starts. */
  startsAt: Date | null;
  /** The public API status, for the tooltip. */
  apiStatus: string;
  /** Debounced runs: when it would have started before a later trigger pushed it back, and the
   * latest it can be pushed to. */
  debounce?: { key: string; originalStartsAt: Date | null; latestStartsAt: Date | null };
  /** The capacity that holds it, for At a limit. */
  capacity?: {
    scope: "queue" | "key" | "total" | "environment" | "limit";
    name: string;
    running: number;
    limit: number;
    queued: number;
  };
};

/** One version in the environment's recent history. */
export type WaitingVersion = {
  version: string;
  /** Deployment short code for linking; null in dev. */
  shortCode: string | null;
  at: Date;
  hasTask: boolean;
  hasQueue: boolean;
  current: boolean;
  locked: boolean;
};

/** The answer plus the live state along the run's path, for the run page. */
export type RunWaitingView = {
  /** The run status this view was built from. */
  status: string;
  notStarted: NotStarted;
  createdAt: Date;
  environmentType: string;
  taskIdentifier: string;
  queue: {
    friendlyId: string | null;
    name: string;
    paused: boolean;
    queued: number | null;
    running: number | null;
    limit: number | null;
  };
  key: { key: string; queued: number; running: number; limit: number | null } | null;
  /** The queue's cap across every key, when it has one. */
  total: { running: number; limit: number } | null;
  /** The named concurrency limits the run also holds. */
  limits: RunQueueWaiting["limits"];
  env: {
    running: number;
    /** What the queue enforces: the base limit times the burst factor. */
    limit: number;
    /** The limit the Concurrency page shows. */
    baseLimit: number;
    paused: boolean;
    pauseSource: string | null;
  } | null;
  /** How long runs in this queue waited to start over the last hour. */
  usualWait: { p50Ms: number | null; p95Ms: number | null } | null;
  /** Starting soon: the run's locked version is still deploying. */
  deployingVersion: { version: string; shortCode: string; status: string; since: Date } | null;
  /** Oldest first. */
  versions: WaitingVersion[];
  lockedVersion: string | null;
  pending: PendingVersionView | null;
  canManageQueues: boolean;
};

/**
 * How long the run panel waits before asking again why a run hasn't started. A run can wait
 * for days (a delay, a missing deploy), so the poll slows down the longer the panel is open.
 */
export function waitingPollDelayMs(openForMs: number) {
  if (openForMs < 60_000) return 10_000;
  if (openForMs < 10 * 60_000) return 30_000;
  return 60_000;
}
