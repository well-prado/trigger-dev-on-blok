// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/runs/v3/ai/AIToolCallSpanDetails.tsx.
import type { SpanEvent as OtelSpanEvent } from "@trigger.dev/core/v3";
import { CodeBlock } from "~/components/code/CodeBlock";
import { Header3 } from "~/components/primitives/Headers";
import { TruncatedCopyableValue } from "~/components/primitives/TruncatedCopyableValue";
import { SpanEvents } from "~/components/runs/v3/SpanEvents";
import { SpanMetricRow as MetricRow } from "~/components/runs/v3/ai/SpanMetricRow";
import { formatDuration, tryPrettyJson } from "~/components/runs/v3/ai/aiHelpers";

export type AIToolCallData = {
  toolName: string;
  toolCallId: string;
  args?: string;
  durationMs: number;
};

export function AIToolCallSpanDetails({
  data,
  spanEvents,
}: {
  data: AIToolCallData;
  spanEvents?: OtelSpanEvent[];
}) {
  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex-1 overflow-y-auto scrollbar-thin scrollbar-track-transparent scrollbar-thumb-surface-control">
        <div className="flex flex-col px-3">
          {/* Tool info */}
          <div className="flex flex-col gap-1 py-2.5">
            <div className="flex flex-col text-xs @container">
              <MetricRow label="Tool" value={data.toolName} />
              {data.toolCallId && (
                <MetricRow
                  label="Call ID"
                  value={<TruncatedCopyableValue value={data.toolCallId} />}
                />
              )}
              <MetricRow label="Duration" value={formatDuration(data.durationMs)} />
            </div>
          </div>

          {/* Input args */}
          {data.args && (
            <div className="flex flex-col gap-1.5 py-2.5">
              <Header3>Input</Header3>
              <CodeBlock
                code={tryPrettyJson(data.args)}
                maxLines={20}
                showLineNumbers={false}
                showCopyButton
                language="json"
              />
            </div>
          )}

          {spanEvents && spanEvents.some((event) => !event.name.startsWith("trigger.dev/")) && (
            <div className="py-2.5">
              <SpanEvents spanEvents={spanEvents} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
