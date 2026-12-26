// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/alerts/alertCreatedCard.ts.
import { limitScopeLabel } from "~/components/alerts/limitSummary";
import { notifyLabel, type AlertChannel } from "~/components/dashboard-agent/alert-creation/CreationFlow";
import { alertName, conditionSummary, expiryLabel, isComplete, isExpiryTimestamp, labelFor, type FlowAnswers } from "~/components/dashboard-agent/alert-creation/flow-state";
import { VIEW_BLOCK_VERSION, type AlertCreatedBlock, type AlertCreatedRow, type EnvelopedAlertCreatedBlock } from "~/internal/dashboard-agent-contracts";
import { formatNumber } from "~/utils/numberFormatter";

export const EXPIRY_TOKEN_PATTERN = /^(none|deploy|incident|\d+h)$/;

export type CreatedCardFields = {
  name: string;
  conditionSummary: string;
  scopeLabel: string;
  scopeValue?: string;
  environmentTitle?: string;
  behavior: "recurring";
  notifyLabel: string;
  expiryLabel?: string;
  expiresAt?: string;
};

export function scopeLabelFor(answers: FlowAnswers): string {
  return (
    (answers.what ? limitScopeLabel(answers.what, answers.components) : undefined) ??
    labelFor("scope", answers.scope, answers)
  );
}

export function fullConditionSummary(answers: FlowAnswers): string {
  const base = conditionSummary(answers);
  if (!base) return "";
  return answers.windowMinutes ? `${base} for ${formatNumber(answers.windowMinutes)}m` : base;
}

export function createdCardFields(
  answers: FlowAnswers,
  channels: AlertChannel[],
  name?: string,
  environmentTitle?: string
): CreatedCardFields | null {
  if (!isComplete(answers)) return null;
  return {
    name: name ?? alertName(answers),
    conditionSummary: fullConditionSummary(answers),
    scopeLabel: scopeLabelFor(answers),
    scopeValue: answers.scope === "errorGroup" ? undefined : answers.scopeValue,
    environmentTitle,
    behavior: "recurring",
    notifyLabel: notifyLabel(answers, channels),
    ...(isExpiryTimestamp(answers.expiry)
      ? { expiresAt: new Date(answers.expiry!).toISOString() }
      : { expiryLabel: expiryLabel(answers.expiry) }),
  };
}

function lifetimeRow(
  fields: Pick<CreatedCardFields, "expiresAt" | "expiryLabel">
): AlertCreatedRow {
  return fields.expiresAt
    ? { label: "Lifetime", value: `It expires ${fields.expiresAt}.`, expiresAt: fields.expiresAt }
    : {
        label: "Lifetime",
        value: fields.expiryLabel
          ? `It ${fields.expiryLabel}.`
          : "It stays active until you turn it off.",
      };
}

function createdCardRows(fields: CreatedCardFields): AlertCreatedRow[] {
  const scopeVal = fields.scopeValue ? ` · ${fields.scopeValue}` : "";
  const env = fields.environmentTitle ? ` · ${fields.environmentTitle}` : "";
  return [
    lifetimeRow(fields),
    {
      label: "Watching",
      value: `${fields.conditionSummary}${env} · ${fields.scopeLabel}${scopeVal}`,
    },
    { label: "Notifying", value: `Notifying: ${fields.notifyLabel}.` },
    { label: "Placement", value: "It's at the top of your alerts list." },
  ];
}

function createdBlock(
  alertId: string,
  name: string,
  rows: AlertCreatedRow[],
  planItemKey?: string
): EnvelopedAlertCreatedBlock {
  return {
    type: "alert_created",
    id: `alert:${alertId}`,
    revision: 0,
    version: VIEW_BLOCK_VERSION,
    alertId,
    name,
    rows,
    ...(planItemKey ? { planItemKey } : {}),
  };
}

export function alertCreatedBlock(
  alertId: string,
  fields: CreatedCardFields,
  planItemKey?: string
): EnvelopedAlertCreatedBlock {
  return createdBlock(alertId, fields.name, createdCardRows(fields), planItemKey);
}

export function shownCreatedBlock(
  flow: { createdBlock?: AlertCreatedBlock; createdAlertId?: string },
  fields: CreatedCardFields | null
): AlertCreatedBlock | null {
  if (flow.createdBlock) return flow.createdBlock;
  return fields ? alertCreatedBlock(flow.createdAlertId ?? "", fields) : null;
}
