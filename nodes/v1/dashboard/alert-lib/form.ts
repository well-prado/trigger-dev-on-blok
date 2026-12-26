// From apps/webapp/app/v3/services/alerts/alertDraft.ts and utils/errorGroupScope.ts of Trigger.dev 4.9.10 (Apache-2.0); one form where the
// original has one for the chat and one for the panel, and the body of a group beside it.
import { z } from "zod/v3";
import { alertKindSchema, limitSignalSchema, type Condition } from "../../monitoring-alerts/lib/contracts/index.ts";
import type { AlertDraftScope } from "../../monitoring-alerts/lib/draft.ts";

function parseErrorGroupScope(value: string | undefined): AlertDraftScope | undefined {
  if (!value) return undefined;
  const at = value.lastIndexOf("#");
  if (at <= 0 || at === value.length - 1) return undefined;
  return { type: "errorGroup", taskIdentifier: value.slice(0, at), fingerprint: value.slice(at + 1) };
}

const FormSchema = z
  .object({
    capabilityKey: z.string().min(1, "Choose a metric"),
    scopeType: z.enum(["queue", "queuePattern", "task", "all", "errorGroup"]),
    scopeValue: z.string().optional(),
    conditionKind: alertKindSchema,
    operator: z.enum([">", "<"]).optional(),
    value: z.coerce.number().optional(),
    windowMinutes: z.coerce.number().optional(),
    holdMinutes: z.coerce.number().optional(),
    quietWindowMinutes: z.coerce.number().optional(),
    conditionParams: z.record(z.string(), z.number().finite()).optional(),
    compositeMode: z.enum(["any", "all"]).optional(),
    signals: z.array(limitSignalSchema).optional(),
    components: z.array(z.string()).optional(),
    query: z.string().max(8192).optional(),
    querySignalChoice: z.object({ mode: z.enum(["threshold", "absence", "match"]), measure: z.string().optional() }).optional(),
    expiresAt: z.string().optional(),
    notifierChannelIds: z.preprocess((i) => {
      if (typeof i === "string") return i === "" ? [] : [i];
      if (Array.isArray(i)) return i.filter((v) => typeof v === "string" && v !== "");
      return [];
    }, z.string().array()),
  })
  .refine((v) => v.scopeType === "all" || Boolean(v.scopeValue), { message: "Required", path: ["scopeValue"] })
  .refine((v) => v.scopeType !== "errorGroup" || parseErrorGroupScope(v.scopeValue), { message: "Invalid error group", path: ["scopeValue"] })
  .refine((v) => v.conditionKind !== "threshold" || (v.operator !== undefined && v.value !== undefined && Boolean(v.windowMinutes)), { message: "Set an operator, value, and window", path: ["value"] })
  .refine((v) => v.conditionKind !== "absence" || Boolean(v.quietWindowMinutes), { message: "Set a quiet window", path: ["quietWindowMinutes"] })
  .refine((v) => !v.expiresAt || new Date(v.expiresAt).getTime() > Date.now(), { message: "Expiry must be in the future", path: ["expiresAt"] });
type Form = z.infer<typeof FormSchema>;

const Place = { organizationId: z.string().min(1), projectId: z.string().min(1), environmentId: z.string().min(1) };

export const AlertRequestSchema = z
  .object({ ...Place, name: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().trim().max(120).optional()), form: FormSchema })
  .refine((v) => v.form.notifierChannelIds.length > 0, { message: "At least one channel is required", path: ["form", "notifierChannelIds"] });
export type AlertRequest = z.infer<typeof AlertRequestSchema>;

export const GroupRequestSchema = z
  .object({
    ...Place,
    memberAlertIds: z.array(z.string().min(1)).max(200).optional(),
    members: z.array(AlertRequestSchema).min(2).max(20).optional(),
    compositeMode: z.enum(["any", "all"]),
    name: z.string().trim().min(1).max(120),
    notifierChannelIds: z.array(z.string()).min(1, "At least one channel is required"),
    expiresAt: z.string().datetime().optional(),
  })
  .refine((v) => !v.memberAlertIds !== !v.members, { path: ["members"] })
  .refine((v) => (v.members ?? []).every((m) => m.organizationId === v.organizationId && m.projectId === v.projectId && m.environmentId === v.environmentId), { path: ["members"] });
export type GroupRequest = z.infer<typeof GroupRequestSchema>;

export function buildScope(v: Form): AlertDraftScope {
  switch (v.scopeType) {
    case "queue":
      return { type: "queue", queue: v.scopeValue! };
    case "queuePattern":
      return { type: "queuePattern", pattern: v.scopeValue! };
    case "task":
      return { type: "task", taskIdentifier: v.scopeValue! };
    case "all":
      return { type: "all" };
    case "errorGroup":
      return parseErrorGroupScope(v.scopeValue)!;
  }
}

export function buildCondition(v: Form): Condition {
  const holdSec = v.holdMinutes ? v.holdMinutes * 60 : undefined;
  switch (v.conditionKind) {
    case "threshold":
      return { kind: "threshold", operator: v.operator!, value: v.value!, windowSec: (v.windowMinutes ?? 0) * 60, holdSec };
    case "state":
      return { kind: "state", stateKey: v.capabilityKey, holdSec, params: v.conditionParams, compositeMode: v.compositeMode, signals: v.signals, components: v.components };
    case "occurrence":
      return { kind: "occurrence" };
    case "absence":
      return { kind: "absence", quietWindowSec: (v.quietWindowMinutes ?? 0) * 60 };
  }
}
