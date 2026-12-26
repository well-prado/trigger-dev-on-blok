// From apps/webapp/app/v3/services/alerts/createAlertFromDraft.server.ts of Trigger.dev 4.9.10 (Apache-2.0); only what the API makes an alert with.
import {
  conditionSchema,
  getCapability,
  isScopeAllowed,
  notifierRefKey,
  notifierRefSchema,
  validateConditionParams,
  type AlertParams,
  type Condition,
  type NotifierRef,
} from "./contracts/index.ts";
import { querySchemas } from "../../trql/lib/tables.ts";
import {
  analyzeQueryForAlert,
  queryWindowIssue,
  suggestQueryAlertName,
  toQuerySignal,
  type QueryAlertChoice,
} from "./query-alerts/analyze.ts";
import { absenceWindowFloor, absenceWindowMessage } from "./validate.ts";

export type AlertDraftScope = AlertParams["scope"];

/** An alert as it is kept, without what the database gives it. */
export type NewAlertInput = {
  organizationId: string;
  projectId: string;
  environmentId: string;
  capabilityKey: string;
  params: Record<string, unknown>;
  condition: Condition;
  expiresAt?: Date;
  notifiers: NotifierRef[];
  createdBy: string;
  name?: string;
  query?: string;
};

export type CreateAlertFromDraftParams = {
  organizationId: string;
  projectId: string;
  environmentId: string;
  capabilityKey: string;
  scope: AlertDraftScope;
  condition: Condition;
  expiresAt?: Date;
  notifiers: NotifierRef[];
  createdBy: string;
  name?: string;
  query?: string;
  querySignalChoice?: QueryAlertChoice;
};

const QUERY_CAPABILITY_KEY = "custom.query";
const KIND_FOR_MODE = { threshold: "threshold", absence: "absence", match: "occurrence" } as const;

export class UnknownCapabilityError extends Error {
  constructor(capabilityKey: string) {
    super(`Unknown capability: ${capabilityKey}`);
  }
}

export class IncompatibleAlertKindError extends Error {
  constructor(kind: string, capabilityKey: string) {
    super(`"${kind}" is not a valid condition for ${capabilityKey}`);
  }
}

export class AbsenceWindowTooShortError extends Error {
  constructor(public readonly minWindowSec: number) {
    super(absenceWindowMessage(minWindowSec));
  }
}

export class InvalidScopeForCapabilityError extends Error {
  constructor(scopeType: string, capabilityKey: string, message?: string) {
    super(message ?? `"${scopeType}" scope is not valid for ${capabilityKey}`);
  }
}

export class NoNotifiersError extends Error {
  constructor() {
    super("At least one channel is required");
  }
}

export class InvalidNotifierError extends Error {
  constructor() {
    super("Invalid notifier");
  }
}

export class ChatNotifiersNotSupportedError extends Error {
  constructor() {
    super("Chat notifiers are not supported");
  }
}

export class InvalidQueryAlertError extends Error {
  constructor(message: string) {
    super(message);
  }
}

export class InvalidConditionParamsError extends Error {
  constructor(message: string) {
    super(message);
  }
}

export const QUERY_DOMAIN_ERRORS = [
  UnknownCapabilityError,
  IncompatibleAlertKindError,
  AbsenceWindowTooShortError,
  InvalidConditionParamsError,
  InvalidScopeForCapabilityError,
  NoNotifiersError,
  ChatNotifiersNotSupportedError,
  InvalidNotifierError,
];

/** Checks a draft against the capability registry and returns the parsed condition. */
export function assertAlertDraftValid(
  params: Pick<CreateAlertFromDraftParams, "capabilityKey" | "condition" | "notifiers"> & {
    scope: { type: AlertDraftScope["type"] };
  }
): Condition {
  const capability = getCapability(params.capabilityKey);
  if (!capability) {
    throw new UnknownCapabilityError(params.capabilityKey);
  }

  if (!capability.allowedKinds.includes(params.condition.kind)) {
    throw new IncompatibleAlertKindError(params.condition.kind, params.capabilityKey);
  }

  if (!isScopeAllowed(capability, params.scope.type)) {
    throw new InvalidScopeForCapabilityError(params.scope.type, params.capabilityKey);
  }

  const minWindowSec = absenceWindowFloor(capability);
  if (params.condition.kind === "absence" && minWindowSec !== undefined) {
    if (params.condition.quietWindowSec < minWindowSec) {
      throw new AbsenceWindowTooShortError(minWindowSec);
    }
  }

  if (params.notifiers.length === 0) {
    throw new NoNotifiersError();
  }
  for (const notifier of params.notifiers) {
    if (notifier.type === "chat") {
      throw new ChatNotifiersNotSupportedError();
    }
    if (!notifierRefSchema.safeParse(notifier).success) {
      throw new InvalidNotifierError();
    }
  }

  if (
    params.condition.kind === "state" &&
    params.condition.params &&
    Object.keys(params.condition.params).length > 0
  ) {
    try {
      validateConditionParams(params.condition.params, capability.binding.params ?? []);
    } catch (e) {
      throw new InvalidConditionParamsError(e instanceof Error ? e.message : String(e));
    }
  }

  // Applies numeric bounds (e.g. windowSec > 0) in addition to the shape check above.
  return conditionSchema.parse(params.condition);
}

function deriveQueryAlert(params: CreateAlertFromDraftParams, condition: Condition) {
  const query = params.query?.trim();
  if (!query) throw new InvalidQueryAlertError("A query is required");
  const choice = params.querySignalChoice;
  if (!choice) throw new InvalidQueryAlertError("Choose how the query should alert");

  const analysis = analyzeQueryForAlert(query, {
    tableSchemas: querySchemas,
    flags: { QUEUE_METRICS: true },
  });
  const result = toQuerySignal(analysis, choice);
  if (!result.ok) {
    const reason = analysis.ok
      ? analysis.unsupported.find((u) => u.mode === choice.mode)?.message
      : (analysis.errors[0]?.message ?? analysis.unsupported[0]?.message);
    throw new InvalidQueryAlertError(reason ?? result.message);
  }

  if (condition.kind !== KIND_FOR_MODE[choice.mode]) {
    throw new InvalidQueryAlertError(
      `"${condition.kind}" condition doesn't match the "${choice.mode}" mode`
    );
  }

  const windowSec =
    condition.kind === "threshold"
      ? condition.windowSec
      : condition.kind === "absence"
        ? condition.quietWindowSec
        : undefined;
  const windowIssue = windowSec === undefined ? undefined : queryWindowIssue(analysis, windowSec);
  if (windowIssue) throw new InvalidQueryAlertError(windowIssue);

  return {
    query,
    querySignal: result.signal,
    name: params.name ?? suggestQueryAlertName(analysis, choice),
  };
}

export function uniqueNotifiers(notifiers: NotifierRef[]): NotifierRef[] {
  const seen = new Set<string>();
  return notifiers.filter((notifier) => {
    const key = notifierRefKey(notifier);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function buildAlertFromDraft(params: CreateAlertFromDraftParams): NewAlertInput {
  const condition = assertAlertDraftValid(params);
  const derived =
    params.capabilityKey === QUERY_CAPABILITY_KEY ? deriveQueryAlert(params, condition) : undefined;

  return {
    organizationId: params.organizationId,
    projectId: params.projectId,
    environmentId: params.environmentId,
    capabilityKey: params.capabilityKey,
    params: {
      environmentId: params.environmentId,
      scope: params.scope,
      ...(derived && { querySignal: derived.querySignal }),
    },
    condition,
    expiresAt: params.expiresAt,
    notifiers: uniqueNotifiers(params.notifiers),
    createdBy: params.createdBy,
    name: derived?.name ?? params.name,
    ...(derived && { query: derived.query }),
  };
}
