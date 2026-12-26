// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/runs/v3/trace/types.ts.
import type { SerializeFrom } from "~/remix";
import type { TraceViewEvent } from "~/v3/eventRepository/traceViewBuilder";

/** A trace tree event as the run page loader serializes it. */
export type TraceEvent = SerializeFrom<TraceViewEvent>;
