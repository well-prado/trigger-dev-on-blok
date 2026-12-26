// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): internal-packages/dashboard-agent-contracts/src/blocks.ts.
import { z } from "zod";

/**
 * Blocks sharing an `id` are one block over time; the renderer keeps the highest
 * `revision`. Id semantics are frozen: stored transcripts depend on them.
 */
export const blockEnvelopeSchema = z.object({
  id: z.string(),
  revision: z.number().int().nonnegative(),
  version: z.number().int().positive(),
});

const optionalEnvelopeShape = {
  id: z.string().optional(),
  revision: z.number().int().nonnegative().optional(),
  version: z.number().int().positive().optional(),
};

export const VIEW_BLOCK_VERSION = 1;

export const alertCreatedRowSchema = z.object({
  label: z.string(),
  value: z.string(),
  expiresAt: z.string().optional(),
});
export type AlertCreatedRow = z.infer<typeof alertCreatedRowSchema>;

const alertCreatedBlockBodySchema = z.object({
  type: z.literal("alert_created"),
  alertId: z.string(),
  name: z.string(),
  rows: z.array(alertCreatedRowSchema).default([]),
  planItemKey: z.string().optional(),
});

export const alertCreatedBlockSchema = alertCreatedBlockBodySchema.merge(blockEnvelopeSchema);
export const legacyAlertCreatedBlockSchema =
  alertCreatedBlockBodySchema.extend(optionalEnvelopeShape);

export type EnvelopedAlertCreatedBlock = z.infer<typeof alertCreatedBlockSchema>;
export type AlertCreatedBlock = z.infer<typeof legacyAlertCreatedBlockSchema>;
