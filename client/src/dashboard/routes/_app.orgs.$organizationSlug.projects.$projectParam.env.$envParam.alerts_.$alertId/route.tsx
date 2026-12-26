// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.alerts_.$alertId/route.tsx.
import { ArrowLeftIcon, BellSlashIcon } from "@heroicons/react/20/solid";
import { DialogClose } from "@radix-ui/react-dialog";
import { Suspense, useState } from "react";
import { CheckMarkIcon } from "~/assets/icons/CheckMarkIcon";
import { EditPencilIcon } from "~/assets/icons/EditPencilIcon";
import { TrashIcon } from "~/assets/icons/TrashIcon";
import { AlertActivityTable } from "~/components/alerts/AlertActivityTable";
import { AlertDetailChart, AlertDetailFilterBar } from "~/components/alerts/AlertDetailChart";
import { AlertDetailSidebar } from "~/components/alerts/AlertDetailSidebar";
import type { EditAlertPrefill } from "~/components/alerts/EditAlertTranscript";
import { GatedMenuItem } from "~/components/alerts/GatedMenuItem";
import { GroupMemberTiles, GroupMemberTilesPlaceholder, GroupMembershipBanner } from "~/components/alerts/GroupMemberTiles";
import { LegacyAlertsBanner } from "~/components/alerts/LegacyAlertsBanner";
import { pickThresholdSeries } from "~/components/alerts/alertSeriesTypes";
import { CodeBlock } from "~/components/code/CodeBlock";
import { AgentIcon } from "~/components/dashboard-agent/agent-identity";
import { EXPIRY_CHIPS } from "~/components/dashboard-agent/alert-creation/flow-state";
import { useDashboardAgent } from "~/components/dashboard-agent/dashboardAgentLauncher";
import { alertInvestigatePrompt } from "~/components/dashboard-agent/investigate-prompts";
import { environmentFullTitle } from "~/components/environments/EnvironmentLabel";
import { PageBody, PageContainer } from "~/components/layout/AppLayout";
import { Button } from "~/components/primitives/Buttons";
import { Callout } from "~/components/primitives/Callout";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader } from "~/components/primitives/Dialog";
import { Header2, Header3 } from "~/components/primitives/Headers";
import { MarkAsDropdown } from "~/components/primitives/MarkAsDropdown";
import { NavBar, PageTitle } from "~/components/primitives/PageHeader";
import { Popover, PopoverContent, PopoverMenuItem, PopoverVerticalEllipseTrigger } from "~/components/primitives/Popover";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "~/components/primitives/Resizable";
import type { AlertActionIntent, AlertDetail, RouteData } from "~/data.gen";
import { useEnvironment } from "~/hooks/useEnvironment";
import { useOrganization } from "~/hooks/useOrganizations";
import { useProject } from "~/hooks/useProject";
import { GROUP_CAPABILITY_KEY } from "~/internal/alert-contracts";
import { Form, TypedAwait, useActionData, useNavigation, useSearchParams, useSubmit, useTypedLoaderData } from "~/remix";
import { activityRowLink } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.alerts_.$alertId/activityRowLink";
import { buildNotifierOptions, type EditableChannel } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.alerts_.$alertId/editNotifierOptions";
import { pageMeta } from "~/utils/pageTitle";
import { concurrencyQueuePath, v3AlertPath, v3ErrorPath, v3ProjectAlertsPath, v3StandardTaskPath } from "~/utils/pathBuilder";

export const meta = pageMeta("Alert");

type AlertActionData = { error?: string };

// ---- Activity table ------------------------------------------------------------

// ---- Sidebar -------------------------------------------------------------------

function ActionError() {
  const actionData = useActionData<AlertActionData>();
  if (!actionData?.error) return null;
  return (
    <Callout variant="error" className="mt-1">
      {actionData.error}
    </Callout>
  );
}

type AlertPermissions = { canWrite: boolean };

export function DetailActionsMenu({
  alert,
  investigatePrompt,
  permissions,
  onEdit,
  onActivate,
}: {
  alert: AlertDetail;
  investigatePrompt: string;
  permissions: AlertPermissions;
  onEdit: () => void;
  onActivate: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [ungroupOpen, setUngroupOpen] = useState(false);
  const close = () => setMenuOpen(false);
  const agent = useDashboardAgent();
  const submittingIntent = useSubmittingIntent();

  return (
    <>
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverVerticalEllipseTrigger aria-label="Alert actions" />
        <PopoverContent align="end" className="min-w-44 p-1">
          {alert.status.status === "inactive" ? (
            <>
              <GatedMenuItem
                allowed={permissions.canWrite}
                icon={CheckMarkIcon}
                leadingIconClassName="text-success"
                title="Activate"
                onClick={() => {
                  close();
                  onActivate();
                }}
              />
              <hr className="my-0.5 border-grid-bright" />
            </>
          ) : (
            <GatedMenuItem
              allowed={permissions.canWrite}
              icon={EditPencilIcon}
              title="Edit"
              onClick={() => {
                close();
                if (agent) agent.openEditAlert(editPrefill(alert));
                else onEdit();
              }}
            />
          )}
          {alert.status.status === "inactive" && (
            <GatedMenuItem
              allowed={permissions.canWrite}
              icon={TrashIcon}
              title="Delete"
              onClick={() => {
                close();
                setDeleteOpen(true);
              }}
            />
          )}
          {alert.capabilityKey === GROUP_CAPABILITY_KEY && (
            <GatedMenuItem
              allowed={permissions.canWrite}
              icon={TrashIcon}
              title="Ungroup"
              onClick={() => {
                close();
                setUngroupOpen(true);
              }}
            />
          )}
          {agent && (
            <PopoverMenuItem
              icon={AgentIcon}
              title="Investigate"
              onClick={() => {
                close();
                agent.openWith(investigatePrompt);
              }}
            />
          )}
        </PopoverContent>
      </Popover>
      <UngroupDialog open={ungroupOpen} onOpenChange={setUngroupOpen} />
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>Delete alert</DialogHeader>
          <DialogDescription className="mt-2">
            This permanently removes the alert and its activity history. This can't be undone.
          </DialogDescription>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="secondary/medium">Cancel</Button>
            </DialogClose>
            <Form method="post">
              <Button
                type="submit"
                name="intent"
                value="delete"
                variant="danger/medium"
                LeadingIcon={TrashIcon}
                disabled={submittingIntent === "delete"}
              >
                {submittingIntent === "delete" ? "Deleting…" : "Delete"}
              </Button>
            </Form>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function useSubmittingIntent(): AlertActionIntent | null {
  const navigation = useNavigation();
  return navigation.state !== "idle" && navigation.formMethod === "post"
    ? (navigation.formData?.get("intent") as AlertActionIntent | null)
    : null;
}

function UngroupDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const submittingIntent = useSubmittingIntent();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>Ungroup alerts</DialogHeader>
        <DialogDescription className="mt-2">
          This deletes the group. Its alerts keep running and notify on their own again.
        </DialogDescription>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary/medium">Cancel</Button>
          </DialogClose>
          <Form method="post">
            <Button
              type="submit"
              name="intent"
              value="ungroup"
              variant="danger/medium"
              disabled={submittingIntent === "ungroup"}
            >
              {submittingIntent === "ungroup" ? "Ungrouping…" : "Ungroup"}
            </Button>
          </Form>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function HeaderActions({
  status,
  permissions,
  onActivate,
}: {
  status: AlertDetail["status"];
  permissions: AlertPermissions;
  onActivate: () => void;
}) {
  const submittingIntent = useSubmittingIntent();
  const submit = useSubmit();

  const items = [
    status.status === "needs_attention" && {
      intent: "resolve",
      title: "Mark as Resolved",
      icon: CheckMarkIcon,
      iconClass: "text-success",
    },
    status.status === "active" && {
      intent: "stop",
      title: "Mark as Inactive",
      icon: BellSlashIcon,
      iconClass: undefined,
    },
    status.status === "inactive" && {
      intent: "activate",
      title: "Activate",
      icon: CheckMarkIcon,
      iconClass: "text-success",
    },
  ].filter((item) => item !== false);

  if (items.length === 0) return null;

  return (
    <MarkAsDropdown label="Mark Alert As" disabled={submittingIntent !== null}>
      {(close) =>
        items.map((item) =>
          item.intent === "activate" ? (
            <GatedMenuItem
              key={item.intent}
              allowed={permissions.canWrite}
              icon={item.icon}
              leadingIconClassName={item.iconClass}
              title={item.title}
              onClick={() => {
                close();
                onActivate();
              }}
            />
          ) : (
            <GatedMenuItem
              key={item.intent}
              allowed={permissions.canWrite}
              icon={item.icon}
              leadingIconClassName={item.iconClass}
              title={item.title}
              onClick={() => {
                submit({ intent: item.intent }, { method: "post" });
                close();
              }}
            />
          )
        )
      }
    </MarkAsDropdown>
  );
}

function DetailSidebar({
  alert,
  permissions,
  members,
  inGroup,
  onEdit,
  onActivate,
}: {
  alert: AlertDetail;
  permissions: AlertPermissions;
  members: { id: string; name: string }[];
  inGroup: boolean;
  onEdit: () => void;
  onActivate: () => void;
}) {
  const isGroup = alert.capabilityKey === GROUP_CAPABILITY_KEY;
  const agent = useDashboardAgent();
  const organization = useOrganization();
  const project = useProject();
  const environment = useEnvironment();
  const activate = () => {
    if (agent) agent.openEditAlert({ ...editPrefill(alert), activate: true });
    else onActivate();
  };

  const objectLinkPath =
    alert.objectLink?.kind === "task"
      ? v3StandardTaskPath(organization, project, environment, alert.objectLink.taskIdentifier)
      : alert.objectLink?.kind === "queue"
        ? concurrencyQueuePath(organization, project, environment, {
            friendlyId: alert.objectLink.friendlyId,
          })
        : alert.objectLink?.kind === "fingerprint"
          ? v3ErrorPath(organization, project, environment, {
              fingerprint: alert.objectLink.fingerprint,
            })
          : undefined;

  return (
    <AlertDetailSidebar
      alert={alert}
      environmentTitle={environmentFullTitle(environment)}
      objectLinkPath={objectLinkPath}
      inGroup={inGroup}
      alerts={
        isGroup
          ? members.map((m) => ({
              id: m.id,
              name: m.name,
              path: v3AlertPath(organization, project, environment, m.id),
            }))
          : undefined
      }
      actions={
        <DetailActionsMenu
          alert={alert}
          investigatePrompt={alertInvestigatePrompt({
            alertId: alert.id,
            capabilityKey: alert.capabilityKey,
            environmentId: alert.environmentId,
            scope: alert.scope,
            name: alert.name,
            capabilityTitle: alert.capabilityTitle,
            conditionSummary: alert.conditionSummary,
            windowSec: alert.windowSec,
            latestRaisedEventFacts: alert.latestRaisedEventFacts,
          })}
          permissions={permissions}
          onEdit={onEdit}
          onActivate={activate}
        />
      }
      statusAction={
        <HeaderActions status={alert.status} permissions={permissions} onActivate={activate} />
      }
      footer={<ActionError />}
    />
  );
}

function ActivityPanel({ alert, now }: { alert: AlertDetail; now: Date }) {
  const organization = useOrganization();
  const project = useProject();
  const environment = useEnvironment();

  return (
    <div className="flex h-full flex-col gap-1 overflow-y-hidden">
      <div className="flex items-center justify-between pl-3 pr-2 pt-1">
        <Header3 className="mb-1 mt-2">Activity</Header3>
      </div>
      <AlertActivityTable
        alert={alert}
        now={now}
        rowLink={(event) => activityRowLink(alert, event, { organization, project, environment })}
      />
    </div>
  );
}

// ---- Edit panel ----------------------------------------------------------------

export function editPrefill(alert: AlertDetail): EditAlertPrefill {
  return {
    alertId: alert.id,
    name: alert.name,
    conditionSummary: alert.conditionSummary,
    scopeSummary: alert.scopeSummary,
    notifiers: alert.notifiers.map((n) => ({ key: n.key, label: n.label })),
    expiresAt: alert.expiresAt ? new Date(alert.expiresAt).toISOString() : null,
    compositeMode: alert.capabilityKey === GROUP_CAPABILITY_KEY ? alert.compositeMode : undefined,
  };
}

type ExpiryChoice = "none" | "24h" | "custom";

/** A past expiry starts unanswered so it has to be picked again. */
function initialExpiryChoice(expiresAt: Date | null): ExpiryChoice | undefined {
  if (!expiresAt) return "none";
  return new Date(expiresAt) > new Date() ? "custom" : undefined;
}

function toLocalInput(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function expiryField(choice: ExpiryChoice | undefined, custom: string): string | undefined {
  if (choice === "none") return "none";
  if (choice === "24h") return new Date(Date.now() + 24 * 3_600_000).toISOString();
  if (choice !== "custom" || !custom) return undefined;
  const date = new Date(custom);
  return Number.isNaN(date.getTime()) || date <= new Date() ? undefined : date.toISOString();
}

export function EditAlertPanel({
  alert,
  channels,
  activate,
  onCancel,
}: {
  alert: AlertDetail;
  channels: EditableChannel[];
  activate: boolean;
  onCancel: () => void;
}) {
  const navigation = useNavigation();
  const intent = activate ? "activate" : "edit";
  const submitting =
    navigation.state !== "idle" &&
    navigation.formMethod === "post" &&
    navigation.formData?.get("intent") === intent;
  const [expiryChoice, setExpiryChoice] = useState(() => initialExpiryChoice(alert.expiresAt));
  const [customExpiry, setCustomExpiry] = useState(() =>
    expiryChoice === "custom" && alert.expiresAt ? toLocalInput(new Date(alert.expiresAt)) : ""
  );
  const expiresAt = expiryField(expiryChoice, customExpiry);
  const [name, setName] = useState(alert.name);
  const nameValid = name.trim().length >= 1 && name.trim().length <= 120;

  const options = buildNotifierOptions(channels, alert.notifiers);
  const currentKeys = new Set(alert.notifiers.map((n) => n.key));
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => currentKeys);

  function toggleNotifier(key: string) {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const notifierIds = options
    .filter((o) => selectedKeys.has(o.key))
    .map((o) => o.key)
    .join(",");

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4">
      <button
        type="button"
        onClick={onCancel}
        className="mb-3 flex items-center gap-1 text-xs text-text-dimmed transition hover:text-text-bright"
      >
        <ArrowLeftIcon className="size-3.5" />
        Cancel
      </button>
      <div className="mx-auto flex max-w-md flex-col gap-4">
        <Header2>
          {activate ? "Activate" : "Edit"} — {alert.name}
        </Header2>
        <Form method="post" className="flex flex-col gap-4">
          <input type="hidden" name="intent" value={intent} />
          <input type="hidden" name="notifierIds" value={notifierIds} />
          {expiresAt && <input type="hidden" name="expiresAt" value={expiresAt} />}
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-text-dimmed">Condition</span>
            <CodeBlock
              code={alert.conditionSummary}
              showCopyButton={false}
              showLineNumbers={false}
              showOpenInModal={false}
              language="typescript"
              wrap
            />
          </div>
          {alert.capabilityKey === GROUP_CAPABILITY_KEY && (
            <fieldset className="flex flex-col gap-1.5">
              <legend className="pb-1.5 text-xs font-medium text-text-dimmed">Fires when</legend>
              {(["any", "all"] as const).map((value) => (
                <label key={value} className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="compositeMode"
                    value={value}
                    defaultChecked={alert.compositeMode === value}
                  />
                  <span className="text-text-bright">
                    {value === "any" ? "Any alert fires" : "All alerts fire"}
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-text-dimmed">Scope</span>
            <span className="text-sm text-text-bright">{alert.scopeSummary}</span>
          </div>
          {
            <fieldset className="flex flex-col gap-1.5">
              <legend className="pb-1.5 text-xs font-medium text-text-dimmed">
                How long should it stay active?
              </legend>
              {EXPIRY_CHIPS.map((chip) => (
                <label key={chip.value} className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="expiryChoice"
                    checked={expiryChoice === chip.value}
                    onChange={() => setExpiryChoice(chip.value as ExpiryChoice)}
                  />
                  <span className="text-text-bright">{chip.label}</span>
                </label>
              ))}
              {expiryChoice === "custom" && (
                <input
                  type="datetime-local"
                  aria-label="Expires at"
                  value={customExpiry}
                  onChange={(e) => setCustomExpiry(e.target.value)}
                  className="w-fit rounded border border-grid-bright bg-transparent px-2 py-1 text-sm text-text-bright"
                />
              )}
            </fieldset>
          }
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-text-dimmed">Notifiers</span>
            <div className="flex flex-col gap-1.5">
              {options.map((option) => (
                <label key={option.key} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={selectedKeys.has(option.key)}
                    disabled={option.disabled && !selectedKeys.has(option.key)}
                    onChange={() => toggleNotifier(option.key)}
                    className="rounded border-grid-bright"
                  />
                  <span className={option.disabled ? "text-text-dimmed" : "text-text-bright"}>
                    {option.label}
                  </span>
                </label>
              ))}
              {options.length === 0 && (
                <span className="text-xs text-text-dimmed">No channels available</span>
              )}
            </div>
          </div>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="pb-1.5 text-xs font-medium text-text-dimmed">Name</legend>
            <input
              type="text"
              name="name"
              aria-label="Name"
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded border border-grid-bright bg-transparent px-2 py-1 text-sm text-text-bright"
            />
          </fieldset>
          {activate && <span className="text-xs text-text-dimmed">Watching resumes from now</span>}
          <ActionError />
          <div className="flex items-center gap-2 pt-2">
            <Button variant="secondary/small" type="button" onClick={onCancel}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary/small"
              disabled={submitting || !nameValid || (activate && (!expiresAt || !notifierIds))}
            >
              {activate
                ? submitting
                  ? "Activating…"
                  : "Activate"
                : submitting
                  ? "Saving…"
                  : "Save changes"}
            </Button>
          </div>
        </Form>
      </div>
    </div>
  );
}

// ---- Main page -----------------------------------------------------------------

export default function Page() {
  const {
    hasMigratableLegacyAlerts: showLegacyBanner,
    alert,
    metricSeriesEntries,
    healthBands,
    componentSeries,
    limitTiles,
    channels,
    now,
    window: detailWindow,
    createdAt,
    permissions,
    queryGroups,
    querySeriesMode,
    members,
    memberTiles,
    memberOf,
  } = useTypedLoaderData<RouteData["alertsAlertId"]>("alertsAlertId");
  const isGroup = alert.capabilityKey === GROUP_CAPABILITY_KEY;
  const [searchParams, setSearchParams] = useSearchParams();
  const editMode = searchParams.get("edit") === "1";
  const openEdit = (activate: boolean) =>
    setSearchParams((prev) => {
      prev.set("edit", "1");
      if (activate) prev.set("activate", "1");
      else prev.delete("activate");
      return prev;
    });
  const organization = useOrganization();
  const project = useProject();
  const environment = useEnvironment();

  const metricSeriesMap = new Map(metricSeriesEntries);
  const thresholdPick = pickThresholdSeries(metricSeriesMap, alert.scope.type);
  const thresholdHasReadings = (
    thresholdPick.multi ? [...thresholdPick.seriesMap.values()] : [thresholdPick.series]
  ).some((points) => points.some((p) => p.value !== null && p.value !== undefined));
  const displayAlert =
    alert.kind === "threshold" && !thresholdHasReadings ? { ...alert, reading: null } : alert;

  if (editMode) {
    return (
      <PageContainer>
        <NavBar>
          <PageTitle
            title={alert.name}
            backButton={{
              to: v3ProjectAlertsPath(organization, project, environment),
              text: "Alerts",
            }}
          />
        </NavBar>
        <PageBody>
          <EditAlertPanel
            alert={alert}
            channels={channels}
            activate={searchParams.get("activate") === "1" && alert.status.status === "inactive"}
            onCancel={() => {
              setSearchParams((prev) => {
                prev.delete("edit");
                prev.delete("activate");
                return prev;
              });
            }}
          />
        </PageBody>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <NavBar>
        <PageTitle
          title={alert.name}
          backButton={{
            to: v3ProjectAlertsPath(organization, project, environment),
            text: "Alerts",
          }}
        />
      </NavBar>
      <div className="grid grid-rows-[auto_1fr] overflow-hidden">
        <div>
          <LegacyAlertsBanner show={showLegacyBanner} />
          {memberOf && (
            <GroupMembershipBanner
              name={memberOf.name}
              to={v3AlertPath(organization, project, environment, memberOf.id)}
            />
          )}
        </div>
        <PageBody scrollable={false} className="row-start-2">
          <ResizablePanelGroup orientation="horizontal" className="max-h-full">
            <ResizablePanel id="alert-main" min="300px">
              <div
                className={
                  isGroup
                    ? "flex h-full flex-col overflow-y-auto"
                    : "grid h-full grid-rows-[minmax(16rem,auto)_1fr] overflow-hidden"
                }
              >
                {isGroup ? (
                  <div className="flex items-center gap-2 border-b border-grid-bright px-3 py-2">
                    <AlertDetailFilterBar
                      lifetime={detailWindow.isLifetime ? detailWindow : undefined}
                    />
                  </div>
                ) : (
                  <AlertDetailChart
                    alert={alert}
                    metricSeriesMap={metricSeriesMap}
                    healthBands={healthBands}
                    componentSeries={componentSeries}
                    limitTiles={limitTiles}
                    window={detailWindow}
                    now={now}
                    createdAt={createdAt}
                    queryGroups={queryGroups}
                    querySeriesMode={querySeriesMode}
                  />
                )}
                {isGroup && (
                  <Suspense fallback={<GroupMemberTilesPlaceholder count={members.length} />}>
                    <TypedAwait
                      resolve={memberTiles}
                      errorElement={<GroupMemberTilesPlaceholder count={members.length} />}
                    >
                      {({ tiles }) => (
                        <GroupMemberTiles tiles={tiles} window={detailWindow} now={now} />
                      )}
                    </TypedAwait>
                  </Suspense>
                )}
                {isGroup ? (
                  <div className="h-96 shrink-0">
                    <ActivityPanel alert={alert} now={now} />
                  </div>
                ) : (
                  <ActivityPanel alert={alert} now={now} />
                )}
              </div>
            </ResizablePanel>
            <ResizableHandle id="alert-detail-handle" />
            <ResizablePanel
              id="alert-detail"
              min="280px"
              default="380px"
              max="500px"
              isStaticAtRest
            >
              <DetailSidebar
                alert={displayAlert}
                permissions={permissions}
                members={members}
                inGroup={memberOf !== null}
                onEdit={() => openEdit(false)}
                onActivate={() => openEdit(true)}
              />
            </ResizablePanel>
          </ResizablePanelGroup>
        </PageBody>
      </div>
    </PageContainer>
  );
}
