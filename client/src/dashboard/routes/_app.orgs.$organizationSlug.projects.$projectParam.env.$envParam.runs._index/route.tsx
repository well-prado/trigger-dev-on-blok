// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.runs._index/route.tsx.
import { BeakerIcon, BookOpenIcon } from "@heroicons/react/24/solid";
import { Suspense, useState } from "react";
import { ListCheckedIcon } from "~/assets/icons/ListCheckedIcon";
import { QuestionMarkIcon } from "~/assets/icons/QuestionMarkIcon";
import { TaskIcon } from "~/assets/icons/TaskIcon";
import { DevDisconnectedBanner, useDevPresence } from "~/components/DevPresence";
import { DocsHeaderButton, useDocsLink } from "~/components/DocsPanel";
import { ListPagination } from "~/components/ListPagination";
import { StepContentContainer } from "~/components/StepContentContainer";
import { AdminDebugTooltip } from "~/components/admin/debugTooltip";
import { InlineCode } from "~/components/code/InlineCode";
import { WhenAgentUnavailable } from "~/components/dashboard-agent/WhenAgentUnavailable";
import { MainCenteredContainer, PageBody } from "~/components/layout/AppLayout";
import { Badge } from "~/components/primitives/Badge";
import { Button, LinkButton } from "~/components/primitives/Buttons";
import { Header1 } from "~/components/primitives/Headers";
import { InfoPanel } from "~/components/primitives/InfoPanel";
import { NavBar, PageAccessories, PageTitle } from "~/components/primitives/PageHeader";
import { Paragraph } from "~/components/primitives/Paragraph";
import { PulsingDot } from "~/components/primitives/PulsingDot";
import { RESIZABLE_PANEL_ANIMATION, ResizableHandle, ResizablePanel, ResizablePanelGroup, collapsibleHandleClassName } from "~/components/primitives/Resizable";
import { SelectedItemsProvider } from "~/components/primitives/SelectedItemsProvider";
import { ShortcutKey } from "~/components/primitives/ShortcutKey";
import { Spinner } from "~/components/primitives/Spinner";
import { StepNumber } from "~/components/primitives/StepNumber";
import { TextLink } from "~/components/primitives/TextLink";
import { SimpleTooltip } from "~/components/primitives/Tooltip";
import { RunsFilters, type TaskRunListSearchFilters } from "~/components/runs/v3/RunFilters";
import { RunsDisplayOptions } from "~/components/runs/v3/RunsDisplayOptions";
import { RunsListErrorState } from "~/components/runs/v3/RunsListErrorState";
import { TaskRunsTable } from "~/components/runs/v3/TaskRunsTable";
import { CurrentVersionProvider } from "~/components/versions/VersionLabel";
import { BULK_ACTION_RUN_LIMIT } from "~/consts";
import type { RouteData } from "~/data.gen";
import { useEnvironment } from "~/hooks/useEnvironment";
import { useOrganization } from "~/hooks/useOrganizations";
import { useProject } from "~/hooks/useProject";
import { useSearchParams } from "~/hooks/useSearchParam";
import { useShortcutKeys } from "~/hooks/useShortcutKeys";
import { TypedAwait, useLocation, useNavigation, useRevalidator, useTypedLoaderData, type UseDataFunctionReturn } from "~/remix";
import { RUNS_BULK_INSPECTOR_OPEN_VALUE, isRunsListLoading, shouldRevalidateRunsList } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.runs._index/shouldRevalidateRunsList";
import { useRunsLiveReload } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.runs._index/useRunsLiveReload";
import { CreateBulkActionInspector } from "~/routes/resources.orgs.$organizationSlug.projects.$projectParam.env.$envParam.runs.bulkaction";
import { cn } from "~/utils/cn";
import { pageMeta } from "~/utils/pageTitle";
import { v3ProjectPath, v3TestPath, v3TestTaskPath } from "~/utils/pathBuilder";

export const meta = pageMeta("Runs");

export default function Page() {
  const { data, currentVersion, rootOnlyDefault, filters, canCancelRuns, canReplayRuns } =
    useTypedLoaderData<RouteData["runsIndex"]>("runsIndex");
  const { isConnected } = useDevPresence();
  const environment = useEnvironment();

  return (
    <>
      <NavBar>
        <PageTitle title="Runs" accessory={<RunsHelpTooltip />} />
        {environment.type === "DEVELOPMENT" && <DevDisconnectedBanner isConnected={isConnected} />}
        <PageAccessories>
          <AdminDebugTooltip />
          <WhenAgentUnavailable>
            <DocsHeaderButton path="/runs-and-attempts">Runs docs</DocsHeaderButton>
          </WhenAgentUnavailable>
        </PageAccessories>
      </NavBar>
      <PageBody scrollable={false}>
        <CurrentVersionProvider currentVersion={currentVersion}>
          <SelectedItemsProvider
            initialSelectedItems={[]}
            maxSelectedItemCount={BULK_ACTION_RUN_LIMIT}
          >
            {({ selectedItems }) => (
              <Suspense
                fallback={
                  <div className="grid h-full max-h-full grid-rows-[2.5rem_auto] overflow-hidden">
                    <div className="border-b border-grid-bright" />
                    <div className="my-2 flex items-center justify-center">
                      <div className="mx-auto flex items-center gap-2">
                        <Spinner />
                        <Paragraph variant="small">Loading runs</Paragraph>
                      </div>
                    </div>
                  </div>
                }
              >
                <TypedAwait resolve={data} errorElement={<RunsListErrorState />}>
                  {(list) => {
                    return (
                      <RunsList
                        list={list}
                        selectedItems={selectedItems}
                        rootOnlyDefault={rootOnlyDefault}
                        filters={filters}
                        canCancelRuns={canCancelRuns}
                        canReplayRuns={canReplayRuns}
                      />
                    );
                  }}
                </TypedAwait>
              </Suspense>
            )}
          </SelectedItemsProvider>
        </CurrentVersionProvider>
      </PageBody>
    </>
  );
}

function RunsList({
  list,
  selectedItems,
  rootOnlyDefault,
  filters,
  canCancelRuns,
  canReplayRuns,
}: {
  list: Awaited<UseDataFunctionReturn<RouteData["runsIndex"]>["data"]>;
  selectedItems: Set<string>;
  rootOnlyDefault: boolean;
  filters: TaskRunListSearchFilters;
  canCancelRuns: boolean;
  canReplayRuns: boolean;
}) {
  const revalidator = useRevalidator();
  const location = useLocation();
  const navigation = useNavigation();
  const isLoading = isRunsListLoading(navigation, location.search);
  const organization = useOrganization();
  const project = useProject();
  const environment = useEnvironment();
  const { has, replace } = useSearchParams();
  const { visibleRuns, showNewRunsBanner, newRunsCount, dismissNewRuns, childrenStatusesBasePath } =
    useRunsLiveReload({
      runs: list.runs,
      hasAnyRuns: list.hasAnyRuns,
      isLoading,
      organizationSlug: organization.slug,
      projectSlug: project.slug,
      environmentSlug: environment.slug,
    });

  const onClickShowNewRuns = () => {
    const isPaginated = has("cursor") || has("direction");
    dismissNewRuns();
    if (isPaginated) {
      replace({
        cursor: undefined,
        direction: undefined,
      });
      return;
    }

    revalidator.revalidate();
  };

  // Shortcut keys for bulk actions — disabled when the role can't perform them.
  useShortcutKeys({
    shortcut: { key: "r" },
    disabled: !canReplayRuns,
    action: (e) => {
      replace({
        bulkInspector: RUNS_BULK_INSPECTOR_OPEN_VALUE,
        action: "replay",
        mode: selectedItems.size > 0 ? "selected" : undefined,
      });
    },
  });
  useShortcutKeys({
    shortcut: { key: "c" },
    disabled: !canCancelRuns,
    action: (e) => {
      replace({
        bulkInspector: RUNS_BULK_INSPECTOR_OPEN_VALUE,
        action: "cancel",
        mode: selectedItems.size > 0 ? "selected" : undefined,
      });
    },
  });

  const isShowingBulkActionInspector = has("bulkInspector") && list.hasAnyRuns;
  const [isBulkInspectorPanelCollapsed, setIsBulkInspectorPanelCollapsed] = useState(
    !isShowingBulkActionInspector
  );
  // Keep content mounted until onCollapseChange reports the panel is fully collapsed.
  const showBulkInspectorContent = isShowingBulkActionInspector || !isBulkInspectorPanelCollapsed;

  return (
    <ResizablePanelGroup orientation="horizontal" className="max-h-full">
      <ResizablePanel id="runs-main" min={"100px"}>
        <div
          className={cn(
            "grid h-full max-h-full overflow-hidden",
            selectedItems.size === 0 ? "grid-rows-1" : "grid-rows-[1fr_auto]"
          )}
        >
          {list.runs.length === 0 && !list.hasAnyRuns ? (
            list.possibleTasks.length === 0 ? (
              <CreateFirstTaskInstructions />
            ) : (
              <RunTaskInstructions
                task={
                  list.filters.tasks.length === 1
                    ? list.possibleTasks.find((t) => t.slug === list.filters.tasks[0])
                    : undefined
                }
              />
            )
          ) : (
            <div className="grid h-full max-h-full grid-rows-[auto_1fr] overflow-hidden">
              <div className="flex items-start justify-between gap-x-2 p-2">
                <RunsFilters
                  possibleTasks={list.possibleTasks}
                  bulkActions={list.bulkActions}
                  hasFilters={list.hasFilters}
                  rootOnlyDefault={rootOnlyDefault}
                />
                <div className="flex items-center justify-end gap-x-1.5">
                  {showNewRunsBanner && (
                    <span className="flex duration-150 animate-in fade-in-0">
                      <Button
                        variant="secondary/small"
                        className="text-text-bright"
                        onClick={onClickShowNewRuns}
                        LeadingIcon={<PulsingDot className="h-2 w-2" />}
                        tooltip="Refresh to see new runs"
                        aria-label="New runs created. Refresh to see new runs."
                      >
                        {newRunsCount >= 100
                          ? "99+ new runs"
                          : `${newRunsCount} new ${newRunsCount === 1 ? "run" : "runs"}`}
                      </Button>
                    </span>
                  )}
                  {/* Stay mounted while the inspector is open to avoid toolbar layout shift. */}
                  <Button
                    variant="secondary/small"
                    disabled={isShowingBulkActionInspector || (!canCancelRuns && !canReplayRuns)}
                    onClick={() =>
                      replace({
                        bulkInspector: RUNS_BULK_INSPECTOR_OPEN_VALUE,
                        mode: selectedItems.size > 0 ? "selected" : undefined,
                      })
                    }
                    LeadingIcon={ListCheckedIcon}
                    className={cn(
                      selectedItems.size > 0 ? "pr-1" : undefined,
                      isShowingBulkActionInspector && "pointer-events-none invisible"
                    )}
                    tooltip={
                      !canCancelRuns && !canReplayRuns ? (
                        "You don't have permission to cancel or replay runs"
                      ) : (
                        <div className="-mr-1 flex items-center gap-3 text-xs text-text-dimmed">
                          <div className="flex items-center gap-0.5">
                            <span>Replay</span>
                            <ShortcutKey shortcut={{ key: "r" }} variant={"small"} />
                          </div>
                          <div className="flex items-center gap-0.5">
                            <span>Cancel</span>
                            <ShortcutKey shortcut={{ key: "c" }} variant={"small"} />
                          </div>
                        </div>
                      )
                    }
                  >
                    <span className="flex items-center gap-x-1 whitespace-nowrap text-text-bright">
                      <span>Bulk action</span>
                      {selectedItems.size > 0 && (
                        <Badge variant="rounded">{selectedItems.size}</Badge>
                      )}
                    </span>
                  </Button>
                  <RunsDisplayOptions />
                  <ListPagination list={list} />
                </div>
              </div>

              <TaskRunsTable
                total={visibleRuns.length}
                hasFilters={list.hasFilters}
                filters={list.filters}
                runs={visibleRuns}
                childrenStatusesBasePath={childrenStatusesBasePath}
                isLoading={isLoading}
                allowSelection
                rootOnlyDefault={rootOnlyDefault}
                canCancelRuns={canCancelRuns}
                canReplayRuns={canReplayRuns}
                canWidenPeriod
              />
            </div>
          )}
        </div>
      </ResizablePanel>
      <ResizableHandle
        id="runs-handle"
        className={collapsibleHandleClassName(isShowingBulkActionInspector)}
      />
      <ResizablePanel
        id="bulk-action-inspector"
        default="400px"
        min="400px"
        max="600px"
        className="overflow-hidden"
        collapsible
        collapsed={!isShowingBulkActionInspector}
        onCollapseChange={setIsBulkInspectorPanelCollapsed}
        collapsedSize="0px"
        collapseAnimation={RESIZABLE_PANEL_ANIMATION}
      >
        <div className="h-full" style={{ minWidth: 400 }}>
          {showBulkInspectorContent && (
            <CreateBulkActionInspector
              filters={filters}
              selectedItems={selectedItems}
              hasBulkActions={list.bulkActions.length > 0}
            />
          )}
        </div>
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

function CreateFirstTaskInstructions() {
  const organization = useOrganization();
  const project = useProject();
  return (
    <MainCenteredContainer className="max-w-md">
      <InfoPanel
        icon={TaskIcon}
        iconClassName="text-blue-500"
        panelClassName="max-full"
        title="Create your first task"
        accessory={
          <LinkButton to={v3ProjectPath(organization, project)} variant="primary/small">
            Create a task
          </LinkButton>
        }
      >
        <Paragraph variant="small">
          Before running a task, you must first create one. Follow the instructions on the{" "}
          <TextLink to={v3ProjectPath(organization, project)}>Tasks</TextLink> page to create a
          task, then return here to run it.
        </Paragraph>
      </InfoPanel>
    </MainCenteredContainer>
  );
}

function RunTaskInstructions({ task }: { task?: { slug: string } }) {
  const docsLink = useDocsLink();
  const organization = useOrganization();
  const project = useProject();
  const environment = useEnvironment();
  return (
    <MainCenteredContainer className="max-w-prose">
      <Header1 className="mb-6 border-b py-2">How to run your tasks</Header1>
      <StepNumber stepNumber="A" title="Trigger a test run" />
      <StepContentContainer>
        <Paragraph spacing>
          Perform a test run with a payload directly from the dashboard.
        </Paragraph>
        <LinkButton
          to={
            task
              ? v3TestTaskPath(organization, project, environment, { taskIdentifier: task.slug })
              : v3TestPath(organization, project, environment)
          }
          variant="secondary/medium"
          LeadingIcon={BeakerIcon}
          leadingIconClassName="text-tests"
          className="inline-flex"
        >
          Test
        </LinkButton>
        <div className="mt-6 flex items-center gap-2">
          <hr className="w-full" />
          <Paragraph variant="extra-extra-small/dimmed/caps">OR</Paragraph>
          <hr className="w-full" />
        </div>
      </StepContentContainer>

      <StepNumber stepNumber="B" title="Trigger your task for real" />
      <StepContentContainer>
        <Paragraph spacing>
          Performing a real run depends on the type of trigger your task is using.
        </Paragraph>
        <LinkButton
          {...docsLink("/triggering")}
          variant="docs/medium"
          LeadingIcon={BookOpenIcon}
          className="inline-flex"
        >
          How to trigger a task
        </LinkButton>
      </StepContentContainer>
    </MainCenteredContainer>
  );
}

function RunsHelpTooltip() {
  const project = useProject();
  return (
    <SimpleTooltip
      delayDuration={0}
      button={
        <QuestionMarkIcon className="size-4 text-text-dimmed transition hover:text-text-bright" />
      }
      side="bottom"
      className="max-w-sm p-3"
      disableHoverableContent
      content={
        <div className="flex flex-col gap-3">
          <div>
            <Paragraph variant="small/bright">What is a run?</Paragraph>
            <Paragraph variant="small" className="mt-1">
              A run is a single instance of a task being executed. It's created when you trigger a
              task, for example{" "}
              <InlineCode variant="extra-extra-small">
                yourTask.trigger({`{ foo: "bar" }`})
              </InlineCode>
              . Runs are durable, so they survive crashes, deploys, and restarts, and will
              automatically retry on failure.
            </Paragraph>
          </div>
          {project.secretProxyEnabled && (
            <div>
              <Paragraph variant="small/bright">Secret Proxy</Paragraph>
              <Paragraph variant="small" className="mt-1">
                For sealed variables, task code gets a placeholder instead of the secret. Only
                runtime requests to allowed domains receive the real value.
              </Paragraph>
            </div>
          )}
          <div className="flex flex-col gap-2.5 border-t border-grid-dimmed pt-3">
            <div>
              <Paragraph variant="small/bright">
                <InlineCode>task.trigger()</InlineCode>
              </Paragraph>
              <Paragraph variant="small" className="mt-1">
                Triggered from your backend code, an API call, or another task. Each call creates a
                single run with the payload you pass in.
              </Paragraph>
            </div>
            <div>
              <Paragraph variant="small/bright">Scheduled triggers</Paragraph>
              <Paragraph variant="small" className="mt-1">
                Runs created automatically from a cron schedule attached to a scheduled task. Use
                them for recurring jobs like nightly syncs or hourly cleanups.
              </Paragraph>
            </div>
          </div>
        </div>
      }
    />
  );
}
export { shouldRevalidateRunsList as shouldRevalidate };
