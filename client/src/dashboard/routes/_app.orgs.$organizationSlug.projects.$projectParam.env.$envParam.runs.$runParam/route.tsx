// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.runs.$runParam/route.tsx.
import { ArrowUturnLeftIcon, InformationCircleIcon, LockOpenIcon, StopCircleIcon } from "@heroicons/react/20/solid";
import { useState } from "react";
import { AIChatIcon } from "~/assets/icons/AIChatIcon";
import { ChevronExtraSmallDown } from "~/assets/icons/ChevronExtraSmallDown";
import { ChevronExtraSmallUp } from "~/assets/icons/ChevronExtraSmallUp";
import { DevDisconnectedBanner, useCrossEngineIsConnected } from "~/components/DevPresence";
import { DocsHeaderButton } from "~/components/DocsPanel";
import { AdminDebugTooltip } from "~/components/admin/debugTooltip";
import { WhenAgentUnavailable } from "~/components/dashboard-agent/WhenAgentUnavailable";
import { PageBody } from "~/components/layout/AppLayout";
import { Button, LinkButton } from "~/components/primitives/Buttons";
import { CopyableText } from "~/components/primitives/CopyableText";
import { Dialog, DialogTrigger } from "~/components/primitives/Dialog";
import { InfoPanel } from "~/components/primitives/InfoPanel";
import { NavBar, PageAccessories, PageTitle } from "~/components/primitives/PageHeader";
import { Paragraph } from "~/components/primitives/Paragraph";
import * as Property from "~/components/primitives/PropertyTable";
import { RESIZABLE_PANEL_ANIMATION, ResizableHandle, ResizablePanel, ResizablePanelGroup, collapsibleHandleClassName, useFrozenValue, type ResizableSnapshot } from "~/components/primitives/Resizable";
import { CancelRunDialog } from "~/components/runs/v3/CancelRunDialog";
import { ReplayRunDialog } from "~/components/runs/v3/ReplayRunDialog";
import { getRunFiltersFromSearchParams } from "~/components/runs/v3/RunFilters";
import { RunRelationshipsHeader } from "~/components/runs/v3/trace/ShowParentOrRootLinks";
import { TasksTreeView } from "~/components/runs/v3/trace/TasksTreeView";
import { AdjacentRunsShortcuts, ShortcutWithAction } from "~/components/runs/v3/trace/TraceShortcuts";
import { TraceStatusIndicator } from "~/components/runs/v3/trace/TraceStatusIndicator";
import { RunToolbar, TraceFilters } from "~/components/runs/v3/trace/TraceToolbar";
import { resizableSettings } from "~/components/runs/v3/trace/resizableSettings";
import { useRunTrace, type RunTraceInput } from "~/components/runs/v3/trace/useRunTrace";
import { RunContinuationButtons } from "~/components/sessions/v1/SessionHandover";
import { SESSION_RUN_PARAM } from "~/components/sessions/v1/trace/sessionTraceSelection";
import type { RouteData, SpanOverride } from "~/data.gen";
import { useDebounce } from "~/hooks/useDebounce";
import { useEnvironment } from "~/hooks/useEnvironment";
import { useOrganization } from "~/hooks/useOrganizations";
import { useProject } from "~/hooks/useProject";
import { useReplaceSearchParams } from "~/hooks/useReplaceSearchParams";
import { useSearchParams } from "~/hooks/useSearchParam";
import { useLoaderData, useRevalidator, type SerializeFrom } from "~/remix";
import { RunCreateAlertButton } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.runs.$runParam/RunCreateAlertButton";
import { shouldRevalidateRunPage } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.runs.$runParam/shouldRevalidateRunPage";
import { useCurrentPlan } from "~/routes/_app.orgs.$organizationSlug/route";
import { SpanView } from "~/routes/resources.orgs.$organizationSlug.projects.$projectParam.env.$envParam.runs.$runParam.spans.$spanParam/route";
import { cn } from "~/utils/cn";
import { pageMeta } from "~/utils/pageTitle";
import { v3BillingPath, v3RunPath, v3RunSpanPath, v3RunsPath, v3SessionPath } from "~/utils/pathBuilder";
import { isFinalRunStatus } from "~/v3/taskStatus";

export const meta = pageMeta(({ params }) => [params.runParam ?? "Run", "Runs"]);

type TraceEvent = NonNullable<SerializeFrom<RouteData["runsRunParam"]>["trace"]>["events"][0];

type RunsListNavigation = {
  runs: Array<{ friendlyId: string; spanId: string }>;
  pagination: { next?: string; previous?: string };
  prevPageLastRun?: { friendlyId: string; spanId: string; cursor: string };
  nextPageFirstRun?: { friendlyId: string; spanId: string; cursor: string };
};

type LoaderData = SerializeFrom<RouteData["runsRunParam"]>;

export default function Page() {
  const {
    run,
    trace,
    maximumLiveReloadingSetting,
    runsList,
    resizable,
    canReplayRun,
    canCancelRun,
    alertsEnabled,
  } = useLoaderData<RouteData["runsRunParam"]>("runsRunParam");
  const organization = useOrganization();
  const project = useProject();
  const environment = useEnvironment();
  const isConnected = useCrossEngineIsConnected({
    logCount: trace?.events.length ?? 0,
    isCompleted: run.finishedAt !== null,
  });
  const { value } = useSearchParams();
  const tableState = decodeURIComponent(value("tableState") ?? "");
  const tableStateSearchParams = new URLSearchParams(tableState);
  const filters = getRunFiltersFromSearchParams(tableStateSearchParams);
  const tabParam = value("tab") ?? undefined;
  const spanParam = value("span") ?? undefined;
  const runSession = run.session;

  const [previousRunPath, nextRunPath] = useAdjacentRunPaths({
    organization,
    project,
    environment,
    tableState,
    run,
    runsList,
    tabParam,
    useSpan: !!spanParam,
  });

  const runActions = (
    <>
      {run.isFinished ? null : (
        <ControlledCancelRunDialog
          key={`cancel-${run.friendlyId}`}
          canCancel={canCancelRun}
          runFriendlyId={run.friendlyId}
          redirectPath={v3RunSpanPath(
            organization,
            project,
            environment,
            { friendlyId: run.friendlyId },
            { spanId: run.spanId }
          )}
        />
      )}
      <Dialog key={`replay-${run.friendlyId}`}>
        <DialogTrigger asChild>
          <Button
            variant="secondary/small"
            LeadingIcon={ArrowUturnLeftIcon}
            shortcut={{ key: "R" }}
            className="pr-2"
            disabled={!canReplayRun}
            tooltip={canReplayRun ? undefined : "You don't have permission to replay runs"}
          >
            Replay run
          </Button>
        </DialogTrigger>
        <ReplayRunDialog
          runFriendlyId={run.friendlyId}
          failedRedirect={v3RunSpanPath(
            organization,
            project,
            environment,
            { friendlyId: run.friendlyId },
            { spanId: run.spanId }
          )}
        />
      </Dialog>
    </>
  );

  return (
    <>
      <NavBar>
        <PageTitle
          backButton={{
            to: v3RunsPath(organization, project, environment, filters),
            text: "Runs",
          }}
          title={
            <div className="flex items-center gap-x-0">
              <CopyableText
                value={run.friendlyId}
                variant="text-below"
                className="-ml-1.75 h-6 px-1.5 font-mono text-xs hover:text-text-bright"
              />
              {tableState && (
                <div className="flex">
                  <PreviousRunButton to={previousRunPath} />
                  <NextRunButton to={nextRunPath} />
                </div>
              )}
            </div>
          }
        />
        {environment.type === "DEVELOPMENT" && <DevDisconnectedBanner isConnected={isConnected} />}
        <PageAccessories>
          <AdminDebugTooltip>
            <Property.Table>
              <Property.Item>
                <Property.Label>ID</Property.Label>
                <Property.Value>
                  <CopyableText value={run.id} asChild hideTooltip />
                </Property.Value>
              </Property.Item>
              <Property.Item>
                <Property.Label>Trace ID</Property.Label>
                <Property.Value>
                  <CopyableText value={run.traceId} asChild hideTooltip />
                </Property.Value>
              </Property.Item>
              <Property.Item>
                <Property.Label>Env ID</Property.Label>
                <Property.Value>
                  <CopyableText value={run.environment.id} asChild hideTooltip />
                </Property.Value>
              </Property.Item>
              <Property.Item>
                <Property.Label>Org ID</Property.Label>
                <Property.Value>
                  <CopyableText value={run.environment.organizationId} asChild hideTooltip />
                </Property.Value>
              </Property.Item>
            </Property.Table>
          </AdminDebugTooltip>
          {runSession ? (
            <LinkButton
              variant="secondary/small"
              LeadingIcon={AIChatIcon}
              leadingIconClassName="text-sessions"
              to={`${v3SessionPath(organization, project, environment, runSession.session)}?${SESSION_RUN_PARAM}=${run.friendlyId}`}
            >
              View session
            </LinkButton>
          ) : null}
          <WhenAgentUnavailable>
            <DocsHeaderButton path="/runs">Run docs</DocsHeaderButton>
          </WhenAgentUnavailable>
          {alertsEnabled && !isFinalRunStatus(run.status) ? (
            <RunCreateAlertButton
              taskIdentifier={run.taskIdentifier}
              organization={organization}
              project={project}
              environment={environment}
            />
          ) : null}
        </PageAccessories>
      </NavBar>
      <PageBody scrollable={false}>
        {trace ? (
          <TraceView
            key={run.friendlyId}
            run={run}
            trace={trace}
            maximumLiveReloadingSetting={maximumLiveReloadingSetting}
            resizable={resizable}
            actions={runActions}
          />
        ) : (
          <NoLogsView run={run} resizable={resizable} actions={runActions} />
        )}
      </PageBody>
    </>
  );
}

type TraceViewProps = Pick<LoaderData, "run" | "maximumLiveReloadingSetting" | "resizable"> & {
  trace: NonNullable<LoaderData["trace"]>;
  actions: React.ReactNode;
};

function TraceView({
  run,
  trace,
  maximumLiveReloadingSetting,
  resizable,
  actions,
}: TraceViewProps) {
  const { searchParams, replaceSearchParam } = useReplaceSearchParams();
  const { value: debugValue, replace: replaceDebug } = useSearchParams();
  const selectedSpanId = searchParams.get("span") ?? undefined;
  const frozenSpanId = useFrozenValue(selectedSpanId);
  const displaySpanId = selectedSpanId ?? frozenSpanId;

  const { queuedDuration } = trace;

  const [errorsOnly, setErrorsOnly] = useState(false);
  const [filterText, setFilterText] = useState("");
  const [showQueueTime, setShowQueueTime] = useState(false);

  // The revalidator's identity is unstable; useRunTrace reads the callback from a ref.
  const revalidator = useRevalidator();
  const {
    events,
    duration,
    rootSpanStatus,
    rootStartedAt,
    overridesBySpanId,
    linkedRunIdBySpanId,
    traceStatus,
    retryLoad,
    inspectorRefreshKey,
    messageChanges,
  } = useRunTrace({
    run,
    trace: trace as unknown as RunTraceInput,
    errorsOnly,
    maximumLiveReloadingSetting,
    onRunDataStale: () => revalidator.revalidate(),
  });

  const runSession = run.session;

  const changeToSpan = useDebounce((selectedSpan: string) => {
    replaceSearchParam("span", selectedSpan, { replace: true });
  }, 250);

  // Frozen while the panel is closed, so closing doesn't reload it and reopening catches up.
  const displayRefreshKey = useFrozenValue(selectedSpanId ? inspectorRefreshKey : undefined);

  const spanOverrides = selectedSpanId ? overridesBySpanId?.[selectedSpanId] : undefined;
  const frozenSpanOverrides = useFrozenValue(spanOverrides);
  const displaySpanOverrides = selectedSpanId ? spanOverrides : frozenSpanOverrides;

  // Get the linked run ID for cached spans (map updated as chunks assemble)
  const selectedSpanLinkedRunId = selectedSpanId
    ? linkedRunIdBySpanId?.[selectedSpanId]
    : undefined;
  const frozenLinkedRunId = useFrozenValue(selectedSpanLinkedRunId);
  const displayLinkedRunId =
    (selectedSpanId ? selectedSpanLinkedRunId : frozenLinkedRunId) ?? undefined;

  return (
    <div className="grid h-full max-h-full grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr] overflow-hidden">
      <RunToolbar
        filters={
          <TraceFilters
            onFilterTextChange={setFilterText}
            showQueueTime={showQueueTime}
            onShowQueueTimeChange={setShowQueueTime}
            errorsOnly={errorsOnly}
            onErrorsOnlyChange={setErrorsOnly}
            debug={{
              checked: debugValue("showDebug") === "true",
              onChange: (checked) => replaceDebug({ showDebug: checked ? "true" : "false" }),
            }}
          />
        }
        status={
          <TraceStatusIndicator key={run.friendlyId} status={traceStatus} onRetry={retryLoad} />
        }
        actions={actions}
      />
      <ResizablePanelGroup
        autosaveId={resizableSettings.parent.autosaveId}
        snapshot={resizable.parent as ResizableSnapshot}
        className="h-full max-h-full min-h-0"
      >
        <ResizablePanel
          id={resizableSettings.parent.main.id}
          min={resizableSettings.parent.main.min}
        >
          <div className="flex h-full flex-col overflow-hidden">
            <div className="min-h-0 flex-1">
              <TasksTreeView
                selectedId={selectedSpanId}
                key={events[0]?.id ?? "-"}
                events={events as unknown as TraceEvent[]}
                onSelectedIdChanged={(selectedSpan) => {
                  //instantly close the panel if no span is selected
                  if (!selectedSpan) {
                    replaceSearchParam("span");
                    return;
                  }

                  changeToSpan(selectedSpan);
                }}
                totalDuration={duration}
                rootSpanStatus={rootSpanStatus}
                rootStartedAt={rootStartedAt ? new Date(rootStartedAt) : undefined}
                queuedDuration={queuedDuration}
                environmentType={run.environment.type}
                header={
                  <>
                    <RunRelationshipsHeader
                      rootRun={run.rootTaskRun}
                      parentRun={run.parentTaskRun}
                    />
                    {runSession ? (
                      <RunContinuationButtons
                        handedOverTo={runSession.handedOverTo}
                        continuedFrom={runSession.continuedFrom}
                      />
                    ) : null}
                  </>
                }
                showRootBadge={!run.rootTaskRun}
                shortcutHints={{
                  afterNavigation: <AdjacentRunsShortcuts />,
                  trailing: (
                    <ShortcutWithAction
                      shortcut={{ key: "Q" }}
                      title="Queue time"
                      action={() => {}}
                    />
                  ),
                }}
                isCompleted={run.finishedAt !== null}
                treeSnapshot={resizable.tree as ResizableSnapshot}
                errorsOnly={errorsOnly}
                filterText={filterText}
                showQueueTime={showQueueTime}
                messageChanges={messageChanges}
              />
            </div>
          </div>
        </ResizablePanel>
        <ResizableHandle
          id={resizableSettings.parent.handleId}
          className={collapsibleHandleClassName(!!selectedSpanId)}
        />
        <ResizablePanel
          id={resizableSettings.parent.inspector.id}
          default={resizableSettings.parent.inspector.default}
          min={resizableSettings.parent.inspector.min}
          className="overflow-hidden"
          collapsible
          collapsed={!selectedSpanId}
          onCollapseChange={() => {}}
          collapsedSize="0px"
          collapseAnimation={RESIZABLE_PANEL_ANIMATION}
        >
          <div
            className="h-full"
            style={{ minWidth: parseInt(resizableSettings.parent.inspector.min) }}
          >
            {displaySpanId && (
              <SpanView
                runParam={run.friendlyId}
                spanId={displaySpanId}
                spanOverrides={displaySpanOverrides as SpanOverride | undefined}
                closePanel={() => replaceSearchParam("span")}
                linkedRunId={displayLinkedRunId}
                refreshKey={displayRefreshKey ?? undefined}
              />
            )}
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}

// Controlled wrapper around the cancel dialog. Owns the Radix open state
// so the dialog closes itself once the cancel action transitions through
// submission. We can't `<DialogClose asChild>`-wrap the submit button
// because Radix's onClick handler swallows the button's name=value pair
// that the form action depends on for `redirectUrl`.
function ControlledCancelRunDialog({
  runFriendlyId,
  redirectPath,
  canCancel,
}: {
  runFriendlyId: string;
  redirectPath: string;
  canCancel: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="danger/small"
          LeadingIcon={StopCircleIcon}
          shortcut={{ key: "C" }}
          disabled={!canCancel}
          tooltip={canCancel ? undefined : "You don't have permission to cancel runs"}
        >
          Cancel run…
        </Button>
      </DialogTrigger>
      <CancelRunDialog
        runFriendlyId={runFriendlyId}
        redirectPath={redirectPath}
        onCancelSubmitted={() => setOpen(false)}
      />
    </Dialog>
  );
}

function NoLogsView({
  run,
  resizable,
  actions,
}: Pick<LoaderData, "run" | "resizable"> & { actions: React.ReactNode }) {
  const plan = useCurrentPlan();
  const organization = useOrganization();

  const logRetention = plan?.v3Subscription?.plan?.limits.logRetentionDays.number ?? 30;

  const finishedAt = run.finishedAt ? new Date(run.finishedAt) : undefined;
  const now = new Date();

  const daysSinceCompleted = finishedAt
    ? Math.floor((now.getTime() - finishedAt.getTime()) / (1000 * 60 * 60 * 24))
    : undefined;

  const isWithinLogRetention =
    daysSinceCompleted !== undefined && daysSinceCompleted <= logRetention;

  return (
    <div className="grid h-full max-h-full grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr] overflow-hidden">
      <RunToolbar actions={actions} />
      <ResizablePanelGroup
        autosaveId={resizableSettings.parent.autosaveId}
        snapshot={resizable.parent as ResizableSnapshot}
        className="h-full max-h-full min-h-0"
      >
        <ResizablePanel
          id={resizableSettings.parent.main.id}
          min={resizableSettings.parent.main.min}
        >
          <div className="grid h-full place-items-center">
            {daysSinceCompleted === undefined ? (
              // NoLogsView only renders when the loader returns no trace.
              // Buffered runs always carry a synthetic trace (see
              // buildSyntheticTraceForBufferedRun) so they never reach
              // this branch — the message here is the pre-mollifier
              // copy for runs with no finished time and no logs.
              <InfoPanel variant="info" icon={InformationCircleIcon} title="We delete old logs">
                <Paragraph variant="small">
                  We tidy up older logs to keep things running smoothly.
                </Paragraph>
              </InfoPanel>
            ) : isWithinLogRetention ? (
              <InfoPanel
                variant="info"
                icon={InformationCircleIcon}
                title="These logs have been deleted"
              >
                <Paragraph variant="small">
                  Your log retention is {logRetention} days but these logs had already been deleted.
                  From now on only logs from runs that completed {logRetention} days ago will be
                  deleted.
                </Paragraph>
              </InfoPanel>
            ) : daysSinceCompleted <= 30 ? (
              <InfoPanel
                variant="upgrade"
                icon={LockOpenIcon}
                iconClassName="text-indigo-500"
                title="Unlock longer log retention"
                accessory={
                  <LinkButton to={v3BillingPath(organization)} variant="secondary/small">
                    Upgrade
                  </LinkButton>
                }
              >
                <Paragraph variant="small">
                  The logs for this run have been deleted because the run completed{" "}
                  {daysSinceCompleted} days ago.
                </Paragraph>
                <Paragraph variant="small">Upgrade your plan to keep logs for longer.</Paragraph>
              </InfoPanel>
            ) : (
              <InfoPanel
                variant="info"
                icon={InformationCircleIcon}
                title="These logs are more than 30 days old"
              >
                <Paragraph variant="small">
                  We tidy up older logs to keep things running smoothly.
                </Paragraph>
              </InfoPanel>
            )}
          </div>
        </ResizablePanel>
        <ResizableHandle id={resizableSettings.parent.handleId} />
        <ResizablePanel
          id={resizableSettings.parent.inspector.id}
          default={resizableSettings.parent.inspector.default}
          min={resizableSettings.parent.inspector.min}
          isStaticAtRest
        >
          <SpanView runParam={run.friendlyId} spanId={run.spanId} />
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}

function useAdjacentRunPaths({
  organization,
  project,
  environment,
  tableState,
  run,
  runsList,
  tabParam,
  useSpan,
}: {
  organization: { slug: string };
  project: { slug: string };
  environment: { slug: string };
  tableState: string;
  run: { friendlyId: string; spanId: string };
  runsList: RunsListNavigation | null;
  tabParam?: string;
  useSpan?: boolean;
}): [string | null, string | null] {
  if (!runsList || runsList.runs.length === 0) {
    return [null, null];
  }

  const currentIndex = runsList.runs.findIndex((r) => r.friendlyId === run.friendlyId);

  if (currentIndex === -1) {
    return [null, null];
  }

  // Determine previous run: use prevPageLastRun if at first position, otherwise use previous run in list
  let previousRun: { friendlyId: string; spanId: string } | null = null;
  const previousRunTableState = new URLSearchParams(tableState);
  if (currentIndex > 0) {
    previousRun = runsList.runs[currentIndex - 1];
  } else if (runsList.prevPageLastRun) {
    previousRun = runsList.prevPageLastRun;
    // Update tableState with the new cursor for the previous page
    previousRunTableState.set("cursor", runsList.prevPageLastRun.cursor);
    previousRunTableState.set("direction", "backward");
  }

  // Determine next run: use nextPageFirstRun if at last position, otherwise use next run in list
  let nextRun: { friendlyId: string; spanId: string } | null = null;
  const nextRunTableState = new URLSearchParams(tableState);
  if (currentIndex < runsList.runs.length - 1) {
    nextRun = runsList.runs[currentIndex + 1];
  } else if (runsList.nextPageFirstRun) {
    nextRun = runsList.nextPageFirstRun;
    // Update tableState with the new cursor for the next page
    nextRunTableState.set("cursor", runsList.nextPageFirstRun.cursor);
    nextRunTableState.set("direction", "forward");
  }

  const previousURLSearchParams = new URLSearchParams();
  // Encoded like the runs table encodes it: the loader decodes it once more.
  previousURLSearchParams.set("tableState", encodeURIComponent(previousRunTableState.toString()));
  if (previousRun && useSpan) {
    previousURLSearchParams.set("span", previousRun.spanId);
  }
  if (tabParam && useSpan) {
    previousURLSearchParams.set("tab", tabParam);
  }
  const previousRunPath = previousRun
    ? v3RunPath(organization, project, environment, previousRun, previousURLSearchParams)
    : null;

  const nextURLSearchParams = new URLSearchParams();
  nextURLSearchParams.set("tableState", encodeURIComponent(nextRunTableState.toString()));
  if (nextRun && useSpan) {
    nextURLSearchParams.set("span", nextRun.spanId);
  }
  if (tabParam && useSpan) {
    nextURLSearchParams.set("tab", tabParam);
  }
  const nextRunPath = nextRun
    ? v3RunPath(organization, project, environment, nextRun, nextURLSearchParams)
    : null;

  return [previousRunPath, nextRunPath];
}

function PreviousRunButton({ to }: { to: string | null }) {
  return (
    <div className={cn("peer/prev order-1", !to && "pointer-events-none")}>
      <LinkButton
        to={to ? to : "#"}
        variant={"minimal/small"}
        LeadingIcon={ChevronExtraSmallUp}
        leadingIconClassName="size-3 group-hover/button:text-text-bright transition-colors"
        className={cn("flex size-6 max-w-6 items-center", !to && "cursor-not-allowed opacity-50")}
        onClick={(e) => !to && e.preventDefault()}
        shortcut={{ key: "j" }}
        tooltip="Previous Run"
        disabled={!to}
        replace
      />
    </div>
  );
}

function NextRunButton({ to }: { to: string | null }) {
  return (
    <div className={cn("peer/next order-3", !to && "pointer-events-none")}>
      <LinkButton
        to={to ? to : "#"}
        variant={"minimal/small"}
        LeadingIcon={ChevronExtraSmallDown}
        leadingIconClassName="size-3 group-hover/button:text-text-bright transition-colors"
        className={cn("flex size-6 max-w-6 items-center", !to && "cursor-not-allowed opacity-50")}
        onClick={(e) => !to && e.preventDefault()}
        shortcut={{ key: "k" }}
        tooltip="Next Run"
        disabled={!to}
        replace
      />
    </div>
  );
}
export { shouldRevalidateRunPage as shouldRevalidate };
