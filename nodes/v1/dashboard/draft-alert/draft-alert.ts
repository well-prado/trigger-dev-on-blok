// The order of the refusals is the original's: routes/resources.alerts.create.ts and resources.alerts.group.ts of Trigger.dev 4.9.10.
import { AlertRequestSchema, buildCondition, buildScope, GroupRequestSchema, type AlertRequest, type GroupRequest } from "../alert-lib/form.ts";
import { getCapability, GROUP_CAPABILITY_KEY, type NotifierRef } from "../../monitoring-alerts/lib/contracts/index.ts";
import { assertAlertDraftValid, buildAlertFromDraft, InvalidQueryAlertError, QUERY_DOMAIN_ERRORS, uniqueNotifiers, type NewAlertInput } from "../../monitoring-alerts/lib/draft.ts";
import { alertDisplayName } from "../../monitoring-alerts/lib/shown.ts";
import { validateAlertDraft } from "../../monitoring-alerts/lib/validate.ts";

type Place = { organizationId: string; projectId: string; environmentId: string };
type Input = { asked: Record<string, unknown>; place: Place; channels: string[]; person: string };

class Refusal extends Error {
  constructor(readonly status: number, message: string, readonly issues?: unknown[]) {
    super(message);
  }
}

const samePlace = (asked: Place, place: Place) => asked.organizationId === place.organizationId && asked.projectId === place.projectId && asked.environmentId === place.environmentId;

function notifiersOf(ids: string[], channels: string[]): NotifierRef[] {
  if (!ids.every((id) => channels.includes(id))) throw new Refusal(400, "One or more selected notifiers were not found");
  return ids.map((channelId) => ({ type: "channel", channelId }));
}

const kept = ({ capabilityKey, params, condition, query, expiresAt, notifiers, name }: NewAlertInput) => ({
  capabilityKey, params, condition, query: query ?? null, expiresAt: expiresAt?.toISOString() ?? null, notifiers, name: name ?? null, shownName: alertDisplayName({ name, capabilityKey, params }),
});

function draftOne({ name, form }: AlertRequest, { place, channels, person }: Input) {
  const { capabilityKey, conditionKind, compositeMode, signals, components, query, querySignalChoice } = form;
  const notifiers = notifiersOf(form.notifierChannelIds, channels);
  const scope = buildScope(form);
  const quietWindowSec = conditionKind === "absence" ? (form.quietWindowMinutes ?? 0) * 60 : undefined;
  const wrong = validateAlertDraft({ capability: getCapability(capabilityKey), capabilityKey, surface: "alerts_page", conditionKind, quietWindowSec, scope, compositeMode, signals, components });
  if (wrong) throw new Refusal(400, wrong.message);
  const expiresAt = form.expiresAt ? new Date(form.expiresAt) : undefined;
  return kept(buildAlertFromDraft({ ...place, name, capabilityKey, scope, condition: buildCondition(form), expiresAt, notifiers, createdBy: person, query, querySignalChoice }));
}

function draftGroup(asked: GroupRequest, input: Input) {
  const notifiers = notifiersOf(asked.notifierChannelIds, input.channels);
  const expiresAt = asked.expiresAt ? new Date(asked.expiresAt) : undefined;
  if (expiresAt && expiresAt.getTime() <= Date.now()) throw new Refusal(400, "Pick an expiry in the future");
  const alerts = (asked.members ?? []).map((one) => draftOne(one, input));
  const memberAlertIds = [...new Set(asked.memberAlertIds ?? [])];
  if (memberAlertIds.length + alerts.length < 2) throw new Refusal(400, "A group needs at least 2 alerts");
  const scope = { type: "all" as const };
  const condition = { kind: "state" as const, stateKey: "group", compositeMode: asked.compositeMode };
  assertAlertDraftValid({ capabilityKey: GROUP_CAPABILITY_KEY, condition, notifiers, scope });
  const { place, person } = input;
  const alert = kept({ ...place, capabilityKey: GROUP_CAPABILITY_KEY, params: { environmentId: place.environmentId, scope }, condition, expiresAt, notifiers: uniqueNotifiers(notifiers), createdBy: person, name: asked.name });
  return { alerts, group: { alert, memberAlertIds } };
}

function draft(input: Input) {
  // Only a group names its channels beside its members; an alert does it in its form.
  const read = "form" in input.asked ? AlertRequestSchema.safeParse(input.asked) : GroupRequestSchema.safeParse(input.asked);
  if (!read.success) throw new Refusal(400, "Invalid request", read.error.issues);
  if (!samePlace(read.data, input.place)) throw new Refusal(403, "No access to this environment");
  return "form" in read.data ? { alerts: [draftOne(read.data, input)], group: null } : draftGroup(read.data, input);
}

export default async function execute(input: Input) {
  try {
    return { drafted: { refusal: null, ...draft(input) } };
  } catch (err) {
    const { message, issues } = err as Refusal;
    const status = err instanceof Refusal ? err.status : err instanceof InvalidQueryAlertError ? 422 : QUERY_DOMAIN_ERRORS.some((one) => err instanceof one) ? 400 : undefined;
    if (!status) throw err;
    return { drafted: { refusal: { status, body: { error: message, issues } }, alerts: [], group: null } };
  }
}
