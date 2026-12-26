// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/resources.orgs.$organizationSlug.projects.$projectParam.env.$envParam.runs.bulkaction.tsx.
import { ArrowPathIcon, ExclamationTriangleIcon, InformationCircleIcon } from "@heroicons/react/20/solid";
import { XCircleIcon } from "@heroicons/react/24/outline";
import { useEffect, useRef, useState } from "react";
import simplur from "simplur";
import { ExitIcon } from "~/assets/icons/ExitIcon";
import selectRunsIndividually from "~/assets/images/select-runs-individually.png";
import selectRunsUsingFilters from "~/assets/images/select-runs-using-filters.png";
import { BulkActionAction, BulkActionFilterChips, BulkActionFilterSummary, BulkActionMode, EstimatedCount, hasOnlyDefaultFilters } from "~/components/BulkActionFilterSummary";
import { EnvironmentCombo, environmentFullTitle } from "~/components/environments/EnvironmentLabel";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "~/components/primitives/Accordion";
import { Button } from "~/components/primitives/Buttons";
import { CheckboxWithLabel } from "~/components/primitives/Checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTrigger } from "~/components/primitives/Dialog";
import { Fieldset } from "~/components/primitives/Fieldset";
import { Header2 } from "~/components/primitives/Headers";
import { Hint } from "~/components/primitives/Hint";
import { Input } from "~/components/primitives/Input";
import { InputGroup } from "~/components/primitives/InputGroup";
import { Label } from "~/components/primitives/Label";
import { Paragraph } from "~/components/primitives/Paragraph";
import { RadioGroup, RadioGroupItem } from "~/components/primitives/RadioButton";
import { Select, SelectItem } from "~/components/primitives/Select";
import { BulkActionModeField } from "~/components/runs/v3/BulkActionModeField";
import { useIgnoredRunFilters } from "~/components/runs/v3/IgnoredRunFilters";
import type { TaskRunListSearchFilters } from "~/components/runs/v3/RunFilters";
import { replayVersionChoices } from "~/components/runs/v3/replayVersions";
import type { RouteData, RuntimeEnvironmentType } from "~/data.gen";
import { useEnvironment } from "~/hooks/useEnvironment";
import { useOptimisticLocation } from "~/hooks/useOptimisticLocation";
import { useOrganization } from "~/hooks/useOrganizations";
import { useProject } from "~/hooks/useProject";
import { useSearchParams } from "~/hooks/useSearchParam";
import { useUser } from "~/hooks/useUser";
import { Form, useNavigation, useTypedFetcher } from "~/remix";
import { RUNS_BULK_INSPECTOR_UI_SEARCH_PARAMS } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.runs._index/shouldRevalidateRunsList";
import { cn } from "~/utils/cn";
import { DEV_VERSION_HINT } from "~/utils/versionLabel";

// Sentinel for the "Override region" dropdown meaning "keep each run's original
// region". Normalized to `undefined` in the action so the service never sees it.
const REPLAY_REGION_NO_OVERRIDE_VALUE = "__no_override__";

// Bulk replay version choices; any other value is a specific version.
const REPLAY_VERSION_CURRENT = "latest";
const REPLAY_VERSION_ORIGINAL = "original";

export function CreateBulkActionInspector({
  filters,
  selectedItems,
  hasBulkActions,
}: {
  filters: TaskRunListSearchFilters;
  selectedItems: Set<string>;
  hasBulkActions: boolean;
}) {
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const organization = useOrganization();
  const project = useProject();
  const environment = useEnvironment();
  const fetcher = useTypedFetcher<RouteData["resourcesOrgsOrganizationSlugProjectsProjectParamEnvEnvParamRunsBulkaction"]>("resourcesOrgsOrganizationSlugProjectsProjectParamEnvEnvParamRunsBulkaction");
  const { load } = fetcher;
  const { value, replace, del } = useSearchParams();
  const action = bulkActionActionFromString(value("action"));
  const location = useOptimisticLocation();
  const user = useUser();

  const ignoredFilters = useIgnoredRunFilters();
  const [replayEnvironmentId, setReplayEnvironmentId] = useState(environment.id);
  // The chosen version belongs to the environment it was chosen in: any environment change,
  // including picking the one already selected, means the current version.
  const [replayVersionChoice, setReplayVersionChoice] = useState<{
    environmentId: string;
    version: string;
  }>({ environmentId: environment.id, version: REPLAY_VERSION_CURRENT });

  useEffect(() => {
    const search = new URLSearchParams(location.search);
    if (replayEnvironmentId !== environment.id) {
      search.set("replayEnvironment", replayEnvironmentId);
      if (selectedItems.size > 0 && selectedItems.size <= 250) {
        for (const id of selectedItems) search.append("replayRunIds", id);
      }
    }
    load(
      `/resources/orgs/${organization.slug}/projects/${project.slug}/env/${environment.slug}/runs/bulkaction?${search.toString()}`
    );
  }, [
    organization.slug,
    project.slug,
    environment.slug,
    environment.id,
    location.search,
    replayEnvironmentId,
    selectedItems,
    load,
  ]);

  // One click, one bulk action: block a second submit until this one's navigation settles.
  const navigation = useNavigation();
  const isSubmitting =
    navigation.state !== "idle" &&
    navigation.formMethod?.toLowerCase() === "post" &&
    (navigation.formAction?.includes("/runs/bulkaction") ?? false);
  const submittedRef = useRef(false);
  useEffect(() => {
    if (navigation.state === "idle") submittedRef.current = false;
  }, [navigation.state]);

  const mode = bulkActionModeFromString(value("mode"));

  const data = fetcher.data != null ? fetcher.data : undefined;

  // Permissive while the fetcher is loading; the action enforces write:runs.
  const canCreateBulkAction = data?.canCreateBulkAction ?? true;

  const impactedCountElement =
    mode === "selected" ? selectedItems.size : <EstimatedCount count={data?.count} />;

  const blockedByIgnoredFilter = mode === "filter" && ignoredFilters.length > 0;
  const confirmDisabledReason = !canCreateBulkAction
    ? "You don't have permission to create bulk actions"
    : blockedByIgnoredFilter
      ? "A filter in the URL was ignored. Fix or remove it before acting on matching runs."
      : undefined;

  const replayEnvironments = data?.replayEnvironments ?? [];
  // Only trust the version list once it has loaded for the chosen environment.
  const versionsLoaded = data?.replayVersionsEnvironmentId === replayEnvironmentId;
  const versionChoices = replayVersionChoices(
    versionsLoaded ? (data?.replayVersions ?? []) : [],
    versionsLoaded ? data?.replayCurrentVersion : undefined
  );
  const replayTargetIsDev =
    replayEnvironments.find((env) => env.id === replayEnvironmentId)?.type === "DEVELOPMENT";
  // Version strings are per environment, so a run's original version only means something in
  // its own environment.
  const replayIntoOtherEnv = replayEnvironmentId !== environment.id;
  const versionItems = [
    { value: REPLAY_VERSION_CURRENT, label: versionChoices.currentLabel },
    ...(replayIntoOtherEnv
      ? []
      : [{ value: REPLAY_VERSION_ORIGINAL, label: "Same as original run" }]),
    ...versionChoices.others,
  ];
  const effectiveReplayVersion =
    !replayTargetIsDev &&
    replayVersionChoice.environmentId === replayEnvironmentId &&
    versionItems.some((v) => v.value === replayVersionChoice.version)
      ? replayVersionChoice.version
      : REPLAY_VERSION_CURRENT;
  const replayEnvironmentLabel = replayEnvironments.find((e) => e.id === replayEnvironmentId);
  const replayMissingCount =
    action === "replay" &&
    replayIntoOtherEnv &&
    versionsLoaded &&
    effectiveReplayVersion === REPLAY_VERSION_CURRENT
      ? data?.replayMissing
      : undefined;
  const replayMissingWarning =
    replayMissingCount && replayEnvironmentLabel
      ? `${replayMissingCount.toLocaleString()} ${
          replayMissingCount === 1 ? "run's task isn't" : "runs' tasks aren't"
        } in ${environmentFullTitle(replayEnvironmentLabel)}'s current version. They'll wait until a deploy includes them.`
      : undefined;

  // Region is a replay-only override and only applies to deployed environments.
  // The default keeps each run in its original region so a bulk action spanning
  // multiple regions doesn't silently re-route runs.
  const regions = data?.regions ?? [];
  const showRegion =
    action === "replay" && environment.type !== "DEVELOPMENT" && regions.length > 1;
  const regionItems = [
    { value: REPLAY_REGION_NO_OVERRIDE_VALUE, label: "Don't override", isDefault: false },
    ...regions.map((r) => ({
      // masterQueue is the region routing key the replay resolves against
      // (WorkerGroupService matches regionOverride on masterQueue); name is display only.
      value: r.masterQueue,
      label: r.description ? `${r.name} — ${r.description}` : r.name,
      isDefault: r.isDefault,
    })),
  ];

  return (
    <Form
      method="post"
      action={`/resources/orgs/${organization.slug}/projects/${project.slug}/env/${environment.slug}/runs/bulkaction${location.search}`}
      className="h-full"
      id="bulk-action-form"
      onSubmit={(e) => {
        if (submittedRef.current || blockedByIgnoredFilter) {
          e.preventDefault();
          return;
        }
        submittedRef.current = true;
      }}
    >
      <input type="hidden" name="failedRedirect" value={`${location.pathname}${location.search}`} />
      <div className="grid h-full max-h-full grid-rows-[2.5rem_1fr_3.25rem] overflow-hidden bg-background-bright">
        <div className="mx-3 flex items-center justify-between gap-2 border-b border-grid-dimmed">
          <Header2 className="whitespace-nowrap">Create a bulk action</Header2>
          <Button
            type="button"
            variant="minimal/small"
            onClick={() => del([...RUNS_BULK_INSPECTOR_UI_SEARCH_PARAMS])}
            TrailingIcon={ExitIcon}
            shortcut={{ key: "esc" }}
            shortcutPosition="before-trailing-icon"
            className="pl-1"
          />
        </div>
        <div className="overflow-y-scroll scrollbar-thin scrollbar-track-transparent scrollbar-thumb-surface-control">
          <div className="px-3 pt-3">
            <Accordion
              type="single"
              collapsible
              defaultValue={!hasBulkActions ? "instructions" : undefined}
            >
              <AccordionItem value="instructions">
                <AccordionTrigger
                  leadingIcon={InformationCircleIcon}
                  leadingIconClassName="text-blue-500"
                >
                  How to create a bulk action
                </AccordionTrigger>
                <AccordionContent>
                  <div className="flex flex-col gap-2">
                    <Paragraph variant="small">
                      Select runs individually using the checkboxes.
                    </Paragraph>
                    <div>
                      <img src={selectRunsIndividually} alt="Select runs individually" />
                    </div>
                    <Paragraph variant="small">
                      Or select runs using the filter menus on this page.
                    </Paragraph>
                    <div>
                      <img src={selectRunsUsingFilters} alt="Select runs using filters" />
                    </div>
                    <Paragraph variant="small">
                      Then complete the form below and click “Cancel runs” or “Replay runs”.
                    </Paragraph>
                  </div>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </div>
          <Fieldset className="p-3">
            {Array.from(selectedItems).map((runId) => {
              return <input key={runId} type="hidden" name="selectedRunIds" value={runId} />;
            })}
            <InputGroup>
              <Label htmlFor="mode">Select</Label>
              <BulkActionModeField
                mode={mode}
                onModeChange={(value) => {
                  replace({ mode: value });
                }}
                filterLabel={
                  <span>
                    {data?.count === 0 ? "" : "All"} <EstimatedCount count={data?.count} /> runs
                    matching your filters
                  </span>
                }
                selectedLabel={simplur`${selectedItems.size} individually selected run[|s]`}
              />
            </InputGroup>
            <InputGroup>
              <Label htmlFor="title">Name</Label>
              <Input name="title" placeholder="A name for this bulk action" autoComplete="off" />
              <Hint>Add a name to identify this bulk action (optional).</Hint>
            </InputGroup>
            <InputGroup>
              <Label htmlFor="action">Bulk action to perform</Label>
              <RadioGroup
                name="action"
                className="flex flex-col items-start gap-2"
                value={action}
                onValueChange={(value) => {
                  replace({ action: value });
                }}
              >
                <RadioGroupItem
                  id="action-cancel"
                  label={
                    <span className="inline-flex items-center gap-1">
                      <XCircleIcon className="size-4 text-error" /> Cancel runs
                    </span>
                  }
                  description="Cancels all runs still in progress. Any finished runs won’t be canceled."
                  value={"cancel"}
                  variant="description"
                />
                <RadioGroupItem
                  id="action-replay"
                  label={
                    <span className="inline-flex items-center gap-1">
                      <ArrowPathIcon className="size-4 text-blue-400" /> Replay runs
                    </span>
                  }
                  description="Replays all selected runs, regardless of current status."
                  value={"replay"}
                  variant="description"
                />
              </RadioGroup>
            </InputGroup>
            {action === "replay" && replayEnvironments.length > 0 && (
              <>
                <InputGroup>
                  <Label htmlFor="replayEnvironment">Environment</Label>
                  <Select
                    name="replayEnvironment"
                    variant="tertiary/medium"
                    dropdownIcon
                    items={replayEnvironments}
                    value={replayEnvironmentId}
                    setValue={(value) => {
                      setReplayEnvironmentId(value as string);
                      setReplayVersionChoice({
                        environmentId: value as string,
                        version: REPLAY_VERSION_CURRENT,
                      });
                    }}
                    text={(value) => renderReplayEnvironment(replayEnvironments, value)}
                  >
                    {replayEnvironments.map((env) => (
                      <SelectItem
                        key={env.id}
                        value={env.id}
                        // The select skips setValue when the picked environment is already
                        // selected, and that pick still means the current version.
                        onClick={() =>
                          setReplayVersionChoice({
                            environmentId: env.id,
                            version: REPLAY_VERSION_CURRENT,
                          })
                        }
                      >
                        <EnvironmentCombo environment={env} />
                      </SelectItem>
                    ))}
                  </Select>
                  <Hint>Replay the runs into another environment of this project.</Hint>
                </InputGroup>
                <InputGroup>
                  <Label htmlFor="version">Version</Label>
                  <Select
                    name="version"
                    variant="tertiary/medium"
                    dropdownIcon
                    items={versionItems}
                    value={effectiveReplayVersion}
                    setValue={(value) =>
                      setReplayVersionChoice({
                        environmentId: replayEnvironmentId,
                        version: value as string,
                      })
                    }
                    disabled={replayTargetIsDev}
                    text={(value) => versionItems.find((v) => v.value === value)?.label}
                  >
                    {versionItems.map((v) => (
                      <SelectItem key={v.value} value={v.value}>
                        {v.label}
                      </SelectItem>
                    ))}
                  </Select>
                  <Hint>
                    {replayTargetIsDev
                      ? DEV_VERSION_HINT
                      : replayIntoOtherEnv
                        ? "Current version runs each replay on the version deployed now in that environment."
                        : "Current version runs each replay on the version deployed now. Same as original run keeps each run on the version it first ran on."}
                  </Hint>
                  {replayMissingWarning ? (
                    <Paragraph
                      variant="extra-small"
                      className="flex items-start gap-1 text-warning"
                    >
                      <ExclamationTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                      {replayMissingWarning}
                    </Paragraph>
                  ) : null}
                </InputGroup>
              </>
            )}
            {showRegion && (
              <InputGroup>
                <Label htmlFor="region">Override region</Label>
                {/* Our Select primitive uses Ariakit, which treats value={undefined}
                    as uncontrolled and keeps stale state when switching environments.
                    The key forces a remount so it reinitializes with the default value. */}
                <Select
                  key={`bulk-region-${environment.id}`}
                  name="region"
                  variant="tertiary/medium"
                  dropdownIcon
                  items={regionItems}
                  defaultValue={REPLAY_REGION_NO_OVERRIDE_VALUE}
                  text={(value) => regionItems.find((r) => r.value === value)?.label}
                >
                  {regionItems.map((r) => (
                    <SelectItem key={r.value} value={r.value}>
                      {r.label}
                      {r.isDefault ? " (default)" : ""}
                    </SelectItem>
                  ))}
                </Select>
                <Hint>
                  By default each run is replayed in its original region. Select a region to run
                  them all there instead.
                </Hint>
              </InputGroup>
            )}
            <InputGroup>
              <Label>Preview</Label>
              <BulkActionFilterSummary
                selected={mode === "selected" ? selectedItems.size : data?.count}
                mode={mode}
                action={action}
                filters={filters}
              />
            </InputGroup>
          </Fieldset>
        </div>
        {blockedByIgnoredFilter && (
          <Paragraph
            variant="extra-small"
            className="border-t border-grid-dimmed px-3 pt-2 text-right"
          >
            Remove the ignored filter to continue
          </Paragraph>
        )}
        <div
          className={cn(
            "flex items-center justify-end gap-2 px-2",
            !blockedByIgnoredFilter && "border-t border-grid-dimmed"
          )}
        >
          <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
            <DialogTrigger asChild>
              <Button
                type="button"
                variant="secondary/medium"
                LeadingIcon={action === "replay" ? ArrowPathIcon : XCircleIcon}
                leadingIconClassName={cn(
                  "w-[1.3rem] h-[1.3rem]",
                  action === "replay" ? "text-blue-400" : "text-error"
                )}
                shortcut={{
                  modifiers: ["meta"],
                  key: "enter",
                  enabledOnInputElements: true,
                }}
                disabled={
                  impactedCountElement === 0 ||
                  isDialogOpen ||
                  isSubmitting ||
                  confirmDisabledReason !== undefined
                }
                tooltip={confirmDisabledReason}
              >
                {action === "replay" ? (
                  <span className="text-text-bright">Replay {impactedCountElement} runs…</span>
                ) : (
                  <span className="text-text-bright">Cancel {impactedCountElement} runs…</span>
                )}
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>{action === "replay" ? "Replay runs" : "Cancel runs"}</DialogHeader>
              <div className="flex flex-col gap-4 pt-2">
                <div className="grid grid-cols-[auto_1fr] items-start gap-x-4 gap-y-2 [&>*]:min-h-5 [&>*]:leading-5">
                  <Paragraph variant="small">Runs</Paragraph>
                  <div className="text-sm text-text-bright">
                    {mode === "selected" ? (
                      simplur`${selectedItems.size} selected run[|s]`
                    ) : hasOnlyDefaultFilters(filters) ? (
                      <>
                        All runs from the last 7 days (<EstimatedCount count={data?.count} />)
                      </>
                    ) : (
                      <div className="flex flex-col gap-2">
                        <BulkActionFilterChips filters={filters} />
                        <span>
                          <EstimatedCount count={data?.count} /> runs
                        </span>
                      </div>
                    )}
                  </div>
                  {action === "replay" && (
                    <>
                      <Paragraph variant="small">Environment</Paragraph>
                      <div className="flex items-center text-sm">
                        {replayEnvironmentLabel ? (
                          <EnvironmentCombo environment={replayEnvironmentLabel} />
                        ) : (
                          <EnvironmentCombo environment={environment} />
                        )}
                      </div>
                      <Paragraph variant="small">Version</Paragraph>
                      <span className="text-sm text-text-bright">
                        {versionItems.find((v) => v.value === effectiveReplayVersion)?.label ??
                          effectiveReplayVersion}
                      </span>
                    </>
                  )}
                </div>
                {replayMissingWarning ? (
                  <Paragraph variant="small" className="text-warning">
                    {replayMissingWarning}
                  </Paragraph>
                ) : null}
                {action === "cancel" && (
                  <Paragraph variant="small">
                    Runs that are still in progress will be canceled. If a run finishes before this
                    bulk action processes it, it can’t be canceled.
                  </Paragraph>
                )}
                <CheckboxWithLabel
                  name="emailNotification"
                  variant="simple/small"
                  label={`Email me when it finishes (${user.email})`}
                  form="bulk-action-form"
                  defaultChecked={false}
                  value="on"
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="tertiary/medium"
                  onClick={() => setIsDialogOpen(false)}
                >
                  Close
                </Button>
                <Button
                  type="submit"
                  form="bulk-action-form"
                  variant={action === "replay" ? "primary/medium" : "danger/medium"}
                  disabled={impactedCountElement === 0 || blockedByIgnoredFilter}
                  isLoading={isSubmitting}
                  shortcut={{
                    modifiers: ["meta"],
                    key: "enter",
                    enabledOnInputElements: true,
                  }}
                >
                  {action === "replay" ? (
                    <span className="text-text-bright">Replay {impactedCountElement} runs</span>
                  ) : (
                    <span className="text-text-bright">Cancel {impactedCountElement} runs</span>
                  )}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>
    </Form>
  );
}

function renderReplayEnvironment(
  environments: { id: string; type: RuntimeEnvironmentType; slug: string; userName?: string }[],
  value: string
) {
  const env = environments.find((e) => e.id === value);
  return env ? <EnvironmentCombo environment={env} /> : undefined;
}

function bulkActionModeFromString(value: string | undefined): BulkActionMode {
  if (!value) return "filter";
  const parsed = BulkActionMode.safeParse(value);
  if (!parsed.success) return "filter";
  return parsed.data;
}

function bulkActionActionFromString(value: string | undefined): BulkActionAction {
  if (!value) return "cancel";
  const parsed = BulkActionAction.safeParse(value);
  if (!parsed.success) return "cancel";
  return parsed.data;
}
