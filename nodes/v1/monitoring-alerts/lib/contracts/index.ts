// From internal-packages/alert-contracts/src/index.ts of Trigger.dev 4.9.10 (Apache-2.0); only where it imports from changed.
export {
  alertAreaSchema,
  AREA_DESCRIPTION,
  alertGroupSchema,
  limitSignalSchema,
  alertSignalSchema,
  alertKindSchema,
  alertUnitSchema,
  alertSurfaceSchema,
  alertFreshnessSchema,
  capabilityParamSchema,
  queryBindingSchema,
  alertBindingSchema,
  alertCapabilitySchema,
  conditionSchema,
  evaluationOutcomeSchema,
  occurrenceSchema,
  occurrenceExpiresAt,
  evaluationResultSchema,
  alertLifecycleSchema,
  alertAttentionSchema,
  observedConditionSchema,
  alertEventTypeSchema,
  alertDeliveryStatusSchema,
  behaviorSchema,
  alertParamsSchema,
  querySignalSchema,
  notifierRefSchema,
  notifierRefKey,
  alertScopeTypeSchema,
  isScopeAllowed,
  ScopeNotAllowedError,
  compileTemplate,
  validateConditionParams,
} from "./schemas.ts";

export type {
  AlertArea,
  AlertGroup,
  LimitSignal,
  AlertSignal,
  AlertKind,
  AlertUnit,
  AlertSurface,
  AlertFreshness,
  CapabilityParam,
  AlertBinding,
  AlertCapability,
  Condition,
  EvaluationOutcome,
  Occurrence,
  EvaluationResult,
  AlertLifecycle,
  AlertAttention,
  ObservedCondition,
  AlertEventType,
  AlertDeliveryStatus,
  Behavior,
  AlertParams,
  QuerySignal,
  NotifierRef,
  AlertScopeType,
} from "./schemas.ts";

export { displayStatus, transition, resolve, expire, stop } from "./transitions.ts";

export type {
  DisplayStatus,
  AlertState,
  TransitionInput,
  TransitionOutput,
} from "./transitions.ts";

export {
  V1_CAPABILITIES,
  CURRENTLY_QUEUED_PREDICATE_PENDING,
  GROUP_CAPABILITY_KEY,
  getCapability,
  listCapabilities,
} from "./registry.ts";

export {
  QUERY_SOURCES,
  getQuerySource,
  querySourcesFor,
  minCadenceForTables,
  modesForTables,
} from "./querySources.ts";
export type { QueryMode, QuerySource } from "./querySources.ts";

export {
  LEGACY_HEALTH_COMPONENTS,
  selectedComponents,
  paramsForComponents,
  componentFactsKey,
  compositeComponentSchema,
  compositeFactsSchema,
} from "./composite.ts";
export type { CompositeComponent, CompositeFacts } from "./composite.ts";
