// The order of the refusals is the original's: createMonitoringAlertsAction.server.ts.
import { MonitoringAlertsCreateBodySchema, type MonitoringAlertsMemberBody } from "../lib/bodies.ts";
import { getCapability, GROUP_CAPABILITY_KEY, validateConditionParams } from "../lib/contracts/index.ts";
import { assertAlertDraftValid, buildAlertFromDraft, InvalidQueryAlertError, QUERY_DOMAIN_ERRORS, uniqueNotifiers, type NewAlertInput } from "../lib/draft.ts";
import { alertDisplayName } from "../lib/shown.ts";
import { stateFields, validateAlertDraft } from "../lib/validate.ts";

type Input = { body: unknown; project?: { id: string; organizationId: string } | null; environment?: { id: string; type: string } | null; channels: string[]; person: string };

class Refusal extends Error {
  constructor(readonly status: number, message: string, readonly issues?: unknown[]) {
    super(message);
  }
}

function checkDraft(draft: MonitoringAlertsMemberBody) {
  const { capabilityKey, condition, params } = draft;
  const capability = getCapability(capabilityKey);
  const wrong = validateAlertDraft({ capability, capabilityKey, surface: "mcp", conditionKind: condition.kind, quietWindowSec: condition.kind === "absence" ? condition.quietWindowSec : undefined, scope: params.scope, ...stateFields(condition) });
  if (wrong) throw new Refusal(["scope", "components", "signals"].includes(wrong.reason) ? 400 : 422, wrong.message);
  checkSettings(draft);
}
function checkSettings({ capabilityKey, condition }: MonitoringAlertsMemberBody) {
  const capability = getCapability(capabilityKey);
  if (!capability || !("params" in condition) || !condition.params) return;
  try {
    validateConditionParams(condition.params, capability.binding.params ?? []);
  } catch (err) {
    throw new Refusal(400, (err as Error).message);
  }
}

const kept = ({ capabilityKey, params, condition, query, expiresAt, notifiers, name }: NewAlertInput) => ({
  capabilityKey, params, condition, query: query ?? null, expiresAt: expiresAt?.toISOString() ?? null, notifiers, name: name ?? null, shownName: alertDisplayName({ name, capabilityKey, params }),
});

function draft({ body, project, environment, channels, person }: Input) {
  const read = MonitoringAlertsCreateBodySchema.safeParse(body);
  if (!read.success) throw new Refusal(400, "Invalid request body", read.error.issues);
  if (!project) throw new Refusal(404, "Project not found");
  const asked = read.data;
  const { condition, members = [] } = asked;
  const isGroup = asked.capabilityKey === GROUP_CAPABILITY_KEY;
  const there = condition.kind === "state" ? condition.memberAlertIds : undefined;
  if (isGroup !== (!!there || members.length > 0)) throw new Refusal(400, `condition.memberAlertIds and members are only valid for ${GROUP_CAPABILITY_KEY}`);
  if (members.some((one) => one.capabilityKey === GROUP_CAPABILITY_KEY || (one.condition.kind === "state" && one.condition.memberAlertIds))) throw new Refusal(400, "A group can't contain another group");
  if (isGroup) checkSettings(asked);
  else checkDraft(asked);
  members.forEach(checkDraft);
  if (!environment) throw new Refusal(404, "Environment not found");
  for (const { notifiers } of [asked, ...members]) {
    const missing = notifiers.flatMap((one) => (one.type === "channel" && !channels.includes(one.channelId) ? [one.channelId] : []));
    if (missing.length > 0) throw new Refusal(422, `notifier channel(s) not found on this project: ${missing.join(", ")}`);
  }

  const ends = (one: MonitoringAlertsMemberBody) => (one.behavior.expiresAt ? new Date(one.behavior.expiresAt) : undefined);
  const about = { organizationId: project.organizationId, projectId: project.id, environmentId: environment.id, createdBy: person };
  const written = (one: MonitoringAlertsMemberBody) => {
    const shared = { ...about, capabilityKey: one.capabilityKey, condition: one.condition, expiresAt: ends(one), notifiers: one.notifiers, name: one.name };
    return kept(one.capabilityKey === "custom.query"
      ? buildAlertFromDraft({ ...shared, scope: one.params.scope, query: one.query, querySignalChoice: one.signal })
      : { ...shared, params: { environmentId: environment.id, scope: one.params.scope, windowSec: one.params.windowSec } });
  };
  if (!isGroup) return { alerts: [written(asked)], group: null };

  const alerts = members.map(written);
  const memberAlertIds = [...new Set(there ?? [])];
  const size = memberAlertIds.length + alerts.length;
  if (size < 2) throw new Refusal(422, "A group needs at least 2 alerts");
  const spoken = { kind: "state" as const, stateKey: "group", compositeMode: (condition.kind === "state" && condition.compositeMode) || ("any" as const) };
  try {
    assertAlertDraftValid({ capabilityKey: GROUP_CAPABILITY_KEY, condition: spoken, notifiers: asked.notifiers, scope: { type: "all" } });
  } catch (err) {
    throw new Refusal(422, (err as Error).message);
  }
  const alert = kept({ ...about, capabilityKey: GROUP_CAPABILITY_KEY, params: { environmentId: environment.id, scope: { type: "all" } }, condition: spoken, expiresAt: ends(asked), notifiers: uniqueNotifiers(asked.notifiers), name: asked.name ?? `Group of ${size} alerts` });
  return { alerts, group: { alert, memberAlertIds } };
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
