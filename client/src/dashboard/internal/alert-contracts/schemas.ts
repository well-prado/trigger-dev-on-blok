// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): internal-packages/alert-contracts/src/schemas.ts.
import { z } from "zod";

export const alertAreaSchema = z.enum([
  "queues",
  "runs",
  "health",
  "limits",
  "errors",
  "query",
  "grouped",
]);
export type AlertArea = z.infer<typeof alertAreaSchema>;

export const AREA_DESCRIPTION: Partial<Record<AlertArea, string>> = {
  grouped: "several alerts combined into one",
  limits:
    "Watch the limits that can interrupt or degrade runtime flow: when hit, they block, drop or slow runs and webhooks.",
};

export const alertGroupSchema = z.enum(["platform", "webhooks"]);
export type AlertGroup = z.infer<typeof alertGroupSchema>;

export const limitSignalSchema = z.enum(["approaching", "limited"]);
export type LimitSignal = z.infer<typeof limitSignalSchema>;

export const alertSignalSchema = z.enum(["metric", "state", "event"]);

export const alertKindSchema = z.enum(["threshold", "state", "occurrence", "absence"]);

export const alertUnitSchema = z.enum([
  "count",
  "duration_ms",
  "percent",
  "rate_per_hour",
  "ms",
  "seconds",
]);

export const alertSurfaceSchema = z.enum(["alerts_page", "contextual", "agent", "mcp"]);
export type AlertSurface = z.infer<typeof alertSurfaceSchema>;

export const alertFreshnessSchema = z.enum(["gauge", "counter", "snapshot"]);

export const alertScopeTypeSchema = z.enum(["queue", "queuePattern", "task", "all", "errorGroup"]);
export type AlertScopeType = z.infer<typeof alertScopeTypeSchema>;

export const capabilityParamSchema = z.object({
  key: z.string(),
  label: z.string(),
  unit: alertUnitSchema.optional(),
  default: z.number().finite(),
  min: z.number().optional(),
  max: z.number().optional(),
  component: z.string().optional(),
});
export type CapabilityParam = z.infer<typeof capabilityParamSchema>;

const CTX_PLACEHOLDER = /\{\{ctx\.([^}]+)\}\}/g;

function ctxNames(template: string | undefined): string[] {
  return template ? [...template.matchAll(CTX_PLACEHOLDER)].map((m) => m[1]!) : [];
}

export const queryBindingSchema = z
  .object({
    type: z.literal("query"),
    template: z.string().optional(),
    table: z.string().optional(),
    minCadenceSec: z.number(),
    compositeOf: z.array(z.string()).optional(),
    params: z.array(capabilityParamSchema).optional(),
    windowParam: z.string().optional(),
    emit: z.enum(["scalar", "rows"]).optional(),
    ctx: z.array(z.string()).optional(),
    seriesTemplate: z.string().optional(),
    rowKey: z.array(z.string()).optional(),
    fullRetention: z.boolean().optional(),
    source: z.literal("custom").optional(),
    measure: z.string().optional(),
    groupBy: z.array(z.string()).optional(),
    rowTimeColumn: z.string().optional(),
    signalTemplates: z
      .object({ approaching: z.string().optional(), limited: z.string().optional() })
      .strict()
      .optional(),
  })
  .superRefine((binding, ctx) => {
    const declared = new Set(binding.ctx ?? []);
    for (const name of [...ctxNames(binding.template), ...ctxNames(binding.seriesTemplate)]) {
      if (!declared.has(name)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `undeclared ctx name: "${name}"` });
      }
    }
  });

export const alertBindingSchema = queryBindingSchema;

export const alertCapabilitySchema = z
  .object({
    key: z.string(),
    area: alertAreaSchema,
    group: alertGroupSchema.optional(),
    signal: alertSignalSchema,
    allowedKinds: z.array(alertKindSchema),
    binding: alertBindingSchema,
    title: z.string(),
    shortTitle: z.string().optional(),
    description: z.string().optional(),
    unit: alertUnitSchema.optional(),
    surfaces: z.array(alertSurfaceSchema),
    curated: z.boolean(),
    minWindowSec: z.number().optional(),
    freshness: alertFreshnessSchema,
    minCadenceSec: z.number(),
    allowedScopes: z.array(alertScopeTypeSchema),
    supportedSignals: z.array(limitSignalSchema).optional(),
  })
  .refine((cap) => cap.area !== "limits" || !!cap.group || !!cap.binding.compositeOf, {
    message: "limits capabilities require a group",
  });
export type AlertCapability = z.infer<typeof alertCapabilitySchema>;

export const querySignalSchema = z
  .object({
    v: z.literal(1),
    sources: z.array(z.object({ sourceId: z.string(), windowColumn: z.string() }).strict()),
    mode: z.enum(["threshold", "absence", "match"]),
    measure: z.string().optional(),
    groupColumns: z.array(z.string()).optional(),
    rowId: z
      .object({ sourceId: z.string(), column: z.string(), eventColumn: z.string() })
      .strict()
      .optional(),
  })
  .strict();

export const alertParamsSchema = z.object({
  environmentId: z.string(),
  scope: z.discriminatedUnion("type", [
    z.object({ type: z.literal("queue"), queue: z.string() }),
    z.object({ type: z.literal("queuePattern"), pattern: z.string() }),
    z.object({ type: z.literal("task"), taskIdentifier: z.string() }),
    z.object({ type: z.literal("all") }),
    /** One error group, identified by task + fingerprint (same pair as errors_v1). */
    z.object({
      type: z.literal("errorGroup"),
      taskIdentifier: z.string(),
      fingerprint: z.string(),
    }),
  ]),
  windowSec: z.number().optional(),
  querySignal: querySignalSchema.optional(),
});
export type AlertParams = z.infer<typeof alertParamsSchema>;
