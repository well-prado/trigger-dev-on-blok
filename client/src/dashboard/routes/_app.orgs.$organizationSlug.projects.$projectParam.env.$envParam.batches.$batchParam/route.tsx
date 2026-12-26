// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.batches.$batchParam/route.tsx.
import { ArrowPathIcon, ExclamationTriangleIcon } from "@heroicons/react/20/solid";
import { motion } from "framer-motion";
import { ExitIcon } from "~/assets/icons/ExitIcon";
import { RunsIcon } from "~/assets/icons/RunsIcon";
import { LinkButton } from "~/components/primitives/Buttons";
import { CopyableText } from "~/components/primitives/CopyableText";
import { DateTime } from "~/components/primitives/DateTime";
import { Header2, Header3 } from "~/components/primitives/Headers";
import { Paragraph } from "~/components/primitives/Paragraph";
import * as Property from "~/components/primitives/PropertyTable";
import { BatchStatusCombo, descriptionForBatchStatus } from "~/components/runs/v3/BatchStatus";
import type { RouteData } from "~/data.gen";
import { useAutoRevalidate } from "~/hooks/useAutoRevalidate";
import { useEnvironment } from "~/hooks/useEnvironment";
import { useOrganization } from "~/hooks/useOrganizations";
import { useProject } from "~/hooks/useProject";
import { useTypedLoaderData } from "~/remix";
import { cn } from "~/utils/cn";
import { formatNumber } from "~/utils/numberFormatter";
import { pageMeta } from "~/utils/pageTitle";
import { v3BatchesPath, v3CreateBulkActionPath, v3RunsPath } from "~/utils/pathBuilder";
import { FAILED_RUN_STATUSES } from "~/v3/taskStatus";

export const meta = pageMeta(({ params }) => [params.batchParam ?? "Batch", "Batches"]);

// Runs in a batch are created after the batch, so this lower bound replaces the runs list's
// 7-day default without dropping older batches' runs.
function batchRunsFrom(createdAt: string) {
  return new Date(createdAt).getTime() - 60_000;
}

export default function Page() {
  const { batch, childRuns } = useTypedLoaderData<RouteData["batchesBatchParam"]>("batchesBatchParam");
  const organization = useOrganization();
  const project = useProject();
  const environment = useEnvironment();

  // Auto-reload when batch is still in progress
  useAutoRevalidate({
    interval: 1000,
    onFocus: true,
    disabled: batch.hasFinished,
  });

  const failedRunsFilter = {
    batchId: batch.friendlyId,
    statuses: [...FAILED_RUN_STATUSES],
    from: batchRunsFrom(batch.createdAt),
  };

  const showProgressMeter =
    batch.isV2 && (batch.status === "PROCESSING" || batch.status === "PARTIAL_FAILED");

  return (
    <div className="grid h-full max-h-full grid-rows-[2.5rem_2.5rem_1fr_3.25rem] overflow-hidden bg-background-bright">
      {/* Header */}
      <div className="mx-3 flex items-center justify-between gap-2 overflow-x-hidden border-b border-grid-dimmed">
        <Header2 className={cn("truncate whitespace-nowrap")}>{batch.friendlyId}</Header2>
        <LinkButton
          to={v3BatchesPath(organization, project, environment)}
          variant="minimal/small"
          TrailingIcon={ExitIcon}
          shortcut={{ key: "esc" }}
          shortcutPosition="before-trailing-icon"
          className="pl-1"
        />
      </div>

      {/* Status bar */}
      <div className="flex items-center justify-between gap-2 border-b border-grid-dimmed px-3 text-sm">
        <BatchStatusCombo status={batch.status} />
        <Paragraph variant="extra-small" className="text-text-dimmed">
          {descriptionForBatchStatus(batch.status)}
        </Paragraph>
      </div>

      {/* Scrollable content */}
      <div className="overflow-y-scroll scrollbar-thin scrollbar-track-transparent scrollbar-thumb-surface-control">
        <div className="space-y-3">
          {/* Progress meter for v2 batches */}
          {showProgressMeter && (
            <div className="px-3 pt-3">
              <BatchProgressMeter
                successCount={batch.successfulRunCount}
                failureCount={batch.failedRunCount}
                totalCount={batch.runCount}
              />
            </div>
          )}

          {/* Properties */}
          <div className="px-3 py-3">
            <Property.Table>
              <Property.Item>
                <Property.Label>ID</Property.Label>
                <Property.Value>
                  <CopyableText value={batch.friendlyId} />
                </Property.Value>
              </Property.Item>
              <Property.Item>
                <Property.Label>Status</Property.Label>
                <Property.Value>
                  <BatchStatusCombo status={batch.status} />
                </Property.Value>
              </Property.Item>
              <Property.Item>
                <Property.Label>Version</Property.Label>
                <Property.Value>{batch.isV2 ? "v2 (Run Engine)" : "v1 (Legacy)"}</Property.Value>
              </Property.Item>
              <Property.Item>
                <Property.Label>Total runs</Property.Label>
                <Property.Value>{formatNumber(batch.runCount)}</Property.Value>
              </Property.Item>
              {batch.isV2 && (
                <>
                  <Property.Item>
                    <Property.Label>Successfully created</Property.Label>
                    <Property.Value className="text-success">
                      {formatNumber(batch.successfulRunCount)}
                    </Property.Value>
                  </Property.Item>
                  {batch.failedRunCount > 0 && (
                    <Property.Item>
                      <Property.Label>Failed to create</Property.Label>
                      <Property.Value className="text-error">
                        {formatNumber(batch.failedRunCount)}
                      </Property.Value>
                    </Property.Item>
                  )}
                </>
              )}
              <Property.Item>
                <Property.Label>Failed runs</Property.Label>
                <Property.Value className={childRuns.failed > 0 ? "text-error" : undefined}>
                  {formatNumber(childRuns.failed)}
                </Property.Value>
              </Property.Item>
              <Property.Item>
                <Property.Label>Canceled runs</Property.Label>
                <Property.Value>{formatNumber(childRuns.canceled)}</Property.Value>
              </Property.Item>
              {batch.idempotencyKey && (
                <Property.Item>
                  <Property.Label>Idempotency key</Property.Label>
                  <Property.Value>
                    <CopyableText value={batch.idempotencyKey} className="font-mono text-xs" />
                  </Property.Value>
                </Property.Item>
              )}
              <Property.Item>
                <Property.Label>Created</Property.Label>
                <Property.Value>
                  <DateTime date={batch.createdAt} />
                </Property.Value>
              </Property.Item>
              {batch.processingStartedAt && (
                <Property.Item>
                  <Property.Label>Processing started</Property.Label>
                  <Property.Value>
                    <DateTime date={batch.processingStartedAt} />
                  </Property.Value>
                </Property.Item>
              )}
              {batch.processingCompletedAt && (
                <Property.Item>
                  <Property.Label>Processing completed</Property.Label>
                  <Property.Value>
                    <DateTime date={batch.processingCompletedAt} />
                  </Property.Value>
                </Property.Item>
              )}
              <Property.Item>
                <Property.Label>Finished</Property.Label>
                <Property.Value>
                  {batch.finishedAt ? <DateTime date={batch.finishedAt} /> : "–"}
                </Property.Value>
              </Property.Item>
            </Property.Table>
          </div>

          {/* Errors section */}
          {batch.errors.length > 0 && (
            <div className="px-3 pb-3">
              <Header3 className="mb-2 flex items-center gap-1.5 text-warning">
                <ExclamationTriangleIcon className="size-4" />
                Run creation errors ({batch.errors.length})
              </Header3>
              <div className="divide-y divide-grid-dimmed rounded-md border border-grid-dimmed bg-background-deep">
                {batch.errors.map((error) => (
                  <div key={error.id} className="px-3 py-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs text-text-dimmed">
                          Item #{error.index}
                        </span>
                        <span className="text-sm text-text-bright">{error.taskIdentifier}</span>
                      </div>
                      {error.errorCode && (
                        <span className="rounded bg-background-hover px-1.5 py-0.5 font-mono text-xs text-text-dimmed">
                          {error.errorCode}
                        </span>
                      )}
                    </div>
                    <Paragraph variant="small" className="mt-1 text-error">
                      {error.error}
                    </Paragraph>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Footer */}
      <div className="flex items-center justify-end gap-2 border-t border-grid-dimmed px-2">
        {childRuns.failed > 0 && (
          <>
            <LinkButton
              variant="tertiary/medium"
              to={v3CreateBulkActionPath(
                organization,
                project,
                environment,
                failedRunsFilter,
                "filter",
                "replay"
              )}
              LeadingIcon={ArrowPathIcon}
              leadingIconClassName="text-indigo-500"
            >
              Replay failed runs
            </LinkButton>
            <LinkButton
              variant="tertiary/medium"
              to={v3RunsPath(organization, project, environment, failedRunsFilter)}
              LeadingIcon={RunsIcon}
              leadingIconClassName="text-error"
            >
              View failed runs
            </LinkButton>
          </>
        )}
        <LinkButton
          variant="secondary/medium"
          to={v3RunsPath(organization, project, environment, {
            batchId: batch.friendlyId,
            from: batchRunsFrom(batch.createdAt),
          })}
          trailingIconClassName="text-runs"
          TrailingIcon={RunsIcon}
          className="text-text-bright"
        >
          View runs
        </LinkButton>
      </div>
    </div>
  );
}

type BatchProgressMeterProps = {
  successCount: number;
  failureCount: number;
  totalCount: number;
};

function BatchProgressMeter({ successCount, failureCount, totalCount }: BatchProgressMeterProps) {
  const processedCount = successCount + failureCount;
  const successPercentage = totalCount === 0 ? 0 : (successCount / totalCount) * 100;
  const failurePercentage = totalCount === 0 ? 0 : (failureCount / totalCount) * 100;

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <Paragraph variant="small/bright">Run creation progress</Paragraph>
        <Paragraph variant="extra-small">
          {formatNumber(processedCount)}/{formatNumber(totalCount)}
        </Paragraph>
      </div>
      <div className="relative h-4 w-full overflow-hidden rounded-sm bg-background-deep">
        <motion.div
          className="absolute left-0 top-0 h-full bg-success"
          initial={{ width: `${successPercentage}%` }}
          animate={{ width: `${successPercentage}%` }}
          transition={{ duration: 0.3, ease: "easeOut" }}
        />
        <motion.div
          className="absolute top-0 h-full bg-error"
          initial={{ width: `${failurePercentage}%`, left: `${successPercentage}%` }}
          animate={{ width: `${failurePercentage}%`, left: `${successPercentage}%` }}
          transition={{ duration: 0.3, ease: "easeOut" }}
        />
      </div>
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-1">
          <div className="h-2 w-2 rounded-[1px] bg-success" />
          <Paragraph variant="extra-small">{formatNumber(successCount)} created</Paragraph>
        </div>
        {failureCount > 0 && (
          <div className="flex items-center gap-1">
            <div className="h-2 w-2 rounded-[1px] bg-error" />
            <Paragraph variant="extra-small">{formatNumber(failureCount)} failed</Paragraph>
          </div>
        )}
      </div>
    </div>
  );
}
