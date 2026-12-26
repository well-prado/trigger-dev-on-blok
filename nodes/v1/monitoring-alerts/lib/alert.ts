import type { AlertEventType, NotifierRef } from "./contracts/index.ts";

/** An alert as it is kept, with its times as dates. */
export type Alert = {
  id: string;
  organizationId: string;
  projectId: string;
  environmentId: string;
  capabilityKey: string;
  params: Record<string, unknown>;
  condition: Record<string, unknown>;
  query: string | null;
  expiresAt: Date | null;
  lifecycle: "active" | "completed" | "expired" | "stopped";
  attention: "clear" | "needs_attention";
  observedCondition: "unknown" | "met" | "not_met";
  pendingMetSince: Date | null;
  evaluatorState: Record<string, unknown> | null;
  nextEvaluationAt: Date | null;
  notifiers: NotifierRef[];
  name: string | null;
  createdAt: Date;
  resolvedAt: Date | null;
  groupId: string | null;
};

const TIMES = ["expiresAt", "pendingMetSince", "nextEvaluationAt", "createdAt", "resolvedAt"] as const;
export type Dated = (typeof TIMES)[number];
export type Kept<T> = { [K in keyof T]: K extends Dated ? string | (T[K] & null) : T[K] };

/** As the database tells it, with dates made of its times. */
export const dated = <T extends object>(kept: Kept<T>) =>
  Object.fromEntries(Object.entries(kept).map(([key, value]) => [key, typeof value === "string" && (TIMES as readonly string[]).includes(key) ? new Date(value) : value])) as T;

/** What an evaluation changes; what it leaves out stays as it is. */
export type Outcome = {
  attention?: Alert["attention"];
  observedCondition?: Alert["observedCondition"];
  observedConditionChangedAt?: Date;
  pendingMetSince?: Date | null;
  evaluatorState?: Record<string, unknown>;
  lifecycle?: Alert["lifecycle"];
  nextEvaluationAt: Date;
  events?: { type: AlertEventType; at: Date; facts: Record<string, unknown>; sourceEventId?: string }[];
  /** Whether its channels are told that it was raised, unless a group speaks for it. */
  notify?: boolean;
  /** The rows never told of before, and when the newest came. */
  occurrences?: { sourceEventId: string; rowTime: Date; expiresAt: Date }[];
  latestAt?: Date | null;
};
