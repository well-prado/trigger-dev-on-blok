// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.apikeys/route.tsx.
import { PencilSquareIcon, PlusIcon } from "@heroicons/react/20/solid";
import { DialogClose } from "@radix-ui/react-dialog";
import { useState } from "react";
import { DocsHeaderButton } from "~/components/DocsPanel";
import { LegacyBadge } from "~/components/FeatureBadges";
import { PermissionDenied } from "~/components/PermissionDenied";
import { AdminDebugTooltip } from "~/components/admin/debugTooltip";
import { CodeBlock } from "~/components/code/CodeBlock";
import { InlineCode } from "~/components/code/InlineCode";
import { WhenAgentUnavailable } from "~/components/dashboard-agent/WhenAgentUnavailable";
import { EnvironmentCombo, environmentFullTitle } from "~/components/environments/EnvironmentLabel";
import { RegenerateApiKeyModal } from "~/components/environments/RegenerateApiKeyModal";
import { MainHorizontallyCenteredContainer, PageBody, PageContainer } from "~/components/layout/AppLayout";
import { Button } from "~/components/primitives/Buttons";
import { Callout } from "~/components/primitives/Callout";
import { CopyableText } from "~/components/primitives/CopyableText";
import { DateTime } from "~/components/primitives/DateTime";
import { Dialog, DialogContent, DialogHeader, DialogTrigger } from "~/components/primitives/Dialog";
import { FormButtons } from "~/components/primitives/FormButtons";
import { Header2 } from "~/components/primitives/Headers";
import { NavBar, PageAccessories, PageTitle } from "~/components/primitives/PageHeader";
import { Paragraph } from "~/components/primitives/Paragraph";
import * as Property from "~/components/primitives/PropertyTable";
import { RESIZABLE_PANEL_ANIMATION, ResizableHandle, ResizablePanel, ResizablePanelGroup, collapsibleHandleClassName } from "~/components/primitives/Resizable";
import { Switch } from "~/components/primitives/Switch";
import { Table, TableBlankRow, TableBody, TableCell, TableCellMenu, TableHeader, TableHeaderCell, TableRow } from "~/components/primitives/Table";
import { InfoIconTooltip, SimpleTooltip } from "~/components/primitives/Tooltip";
import { TruncatedText } from "~/components/primitives/TruncatedText";
import type { RouteData } from "~/data.gen";
import { useEnvironment } from "~/hooks/useEnvironment";
import { useOrganization } from "~/hooks/useOrganizations";
import { useProject } from "~/hooks/useProject";
import { Outlet, useLocation, useParams, useRevalidator, useSearchParams, useTypedLoaderData, type UseDataFunctionReturn } from "~/remix";
import { ApiKeyAccessCell } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.apikeys/ApiKeyAccessCell";
import { ROOT_API_KEY_PARAM, RevokeApiKeyButton, RevokePreviousRootApiKeyButton, apiKeyCreator, editableApiKey } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.apikeys/ApiKeyActions";
import { ViewApiKeyActivityMenuItem, ViewApiKeysHistoryButton } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.apikeys/ApiKeyAuditLog";
import { ApiKeyAllowedIps, ApiKeyLastUsed, EditApiKeyIpRangesButton } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.apikeys/ApiKeyIpRanges";
import { ApiKeyNameCell, EditApiKeyNoteButton } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.apikeys/ApiKeyNote";
import { ApiKeyStatusCombo, QuarantinedStatus, apiKeyStatus } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.apikeys/ApiKeyStatus";
import { DeleteRootKey } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.apikeys/DeleteRootKey";
import { DuplicateApiKeyMenuItem, DuplicatedApiKeyDialog, useDuplicateApiKey } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.apikeys/DuplicateApiKey";
import { EditApiKeyAccessDialog, type EditableApiKey } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.apikeys/EditApiKeyAccessDialog";
import { NewApiKeyDialog } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.apikeys/NewApiKeyDialog";
import { RevokePublicTokensDialog } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.apikeys/RevokePublicTokensDialog";
import { uneditableApiKeyMessage } from "~/utils/apiKeyAccess";
import { apiKeyExpiryEndDay } from "~/utils/apiKeyExpiry";
import { secretKeyPlaceholder } from "~/utils/apiKeyPrefix";
import { pageMeta } from "~/utils/pageTitle";
import { organizationAuditLogCredentialPath, organizationAuditLogPath, v3ApiKeyPath, v3ApiKeysPath } from "~/utils/pathBuilder";
export type { ApiKeyActionData } from "~/data.gen";

export const meta = pageMeta("API keys");

export type ApiKeysOutletContext = {
  apiKeys: ApiKeysData["apiKeys"];
  rootApiKey: ApiKeysData["rootApiKey"];
  quarantinedRootApiKeys: ApiKeysData["quarantinedRootApiKeys"];
  environment: ApiKeysData["environment"];
  environmentLabel: React.ComponentProps<typeof EnvironmentCombo>["environment"];
  availableTasks: string[];
  presets: ApiKeysData["presets"];
  capabilityCatalogue: ApiKeysData["capabilityCatalogue"];
  isRbacPluginAvailable: boolean;
  allowPrivateIpRanges: boolean;
  envVarAvailabilityCliVersion: string;
  canWriteApiKeys: boolean;
  canManagePresets: boolean;
  canEditAccess: boolean;
  hasVercelIntegration: boolean;
  loadedAt: number;
  listPath: string;
};

type ApiKeysData = UseDataFunctionReturn<RouteData["apikeys"]>;

export default function Page() {
  const [createApiKeyOpen, setCreateApiKeyOpen] = useState(false);
  const [editing, setEditing] = useState<EditableApiKey | null>(null);
  const data = useTypedLoaderData<RouteData["apikeys"]>("apikeys");
  const {
    environment,
    rootApiKey,
    rootKeyDeletion,
    canRevokePublicTokens,
    quarantinedRootApiKeys,
    apiKeys,
    canReadApiKeys,
    canWriteApiKeys,
    canManagePresets,
    isRbacPluginAvailable,
    allowPrivateIpRanges,
    envVarAvailabilityCliVersion,
    showRevoked,
    hasVercelIntegration,
    availableTasks,
    presets,
    capabilityCatalogue,
    auditLog,
    loadedAt,
  } = data;
  const revalidator = useRevalidator();
  const location = useLocation();
  const organization = useOrganization();
  const project = useProject();
  const currentEnvironment = useEnvironment();
  const { apiKeyParam } = useParams();
  const isShowingInspector = !!apiKeyParam;
  const listPath = v3ApiKeysPath(organization, project, currentEnvironment);
  // Cells take the selected style too, so a selected row keeps it on hover (see deployments).
  const isRootSelected = apiKeyParam === ROOT_API_KEY_PARAM;
  const rowPath = (apiKeyId: string) =>
    `${v3ApiKeyPath(organization, project, currentEnvironment, apiKeyId)}${location.search}`;
  // Keys belong to the key environment (a preview branch's parent), which their events record.
  const historyPath = organizationAuditLogPath(organization, {
    category: "credentials",
    project: project.id,
    environment: environment.keyEnvironmentId,
  });
  // A key's activity is everything done with it, so only the key is filtered.
  const activityPath = (credential: string) =>
    organizationAuditLogCredentialPath(organization, credential);

  const { duplicated, isDuplicating, duplicate, dismiss } = useDuplicateApiKey(
    `${listPath}${location.search}`,
    currentEnvironment.id
  );

  const apiKeyEnvironmentLabel = {
    ...environment,
    branchName:
      environment.type === "DEVELOPMENT" || environment.type === "PREVIEW"
        ? null
        : environment.branchName,
  };

  // The dialog shows a placeholder, not the root key: use one of your API keys instead.
  const keyPlaceholder = secretKeyPlaceholder(environment.type);
  const envBlock = [
    `TRIGGER_SECRET_KEY="${keyPlaceholder}"`,
    environment.branchName ? `TRIGGER_PREVIEW_BRANCH="${environment.branchName}"` : null,
  ]
    .filter(Boolean)
    .join("\n");

  const hasUsableApiKey = apiKeys.some(
    (apiKey) =>
      !apiKey.revokedAt && !(apiKey.expiresAt && new Date(apiKey.expiresAt).getTime() <= loadedAt)
  );
  const showCreateApiKeyPrompt = !hasUsableApiKey;
  const canLimitAccess = isRbacPluginAvailable && presets !== null;
  const chooseAccessHint = canLimitAccess ? ", and choose what it can access" : "";
  const canEditAccess =
    canWriteApiKeys && isRbacPluginAvailable && presets !== null && capabilityCatalogue !== null;

  function editAccess(apiKey: (typeof apiKeys)[number]) {
    revalidator.revalidate();
    setEditing(editableApiKey(apiKey));
  }

  const outletContext: ApiKeysOutletContext = {
    apiKeys,
    rootApiKey,
    quarantinedRootApiKeys,
    environment,
    environmentLabel: apiKeyEnvironmentLabel,
    availableTasks,
    presets,
    capabilityCatalogue,
    isRbacPluginAvailable,
    allowPrivateIpRanges,
    envVarAvailabilityCliVersion,
    canWriteApiKeys,
    canManagePresets,
    canEditAccess,
    hasVercelIntegration,
    loadedAt,
    listPath: `${listPath}${location.search}`,
  };

  return (
    <PageContainer>
      <NavBar>
        <PageTitle title="API keys" />
        <PageAccessories>
          <AdminDebugTooltip>
            <Property.Table>
              <Property.Item>
                <Property.Label>{environment.slug}</Property.Label>
                <Property.Value>
                  <CopyableText value={environment.id} asChild hideTooltip />
                </Property.Value>
              </Property.Item>
            </Property.Table>
          </AdminDebugTooltip>

          <ViewApiKeysHistoryButton auditLog={auditLog} to={historyPath} />

          <WhenAgentUnavailable>
            <DocsHeaderButton path="/apikeys">API keys docs</DocsHeaderButton>
          </WhenAgentUnavailable>
        </PageAccessories>
      </NavBar>
      <PageBody scrollable={false}>
        {canReadApiKeys ? (
          <ResizablePanelGroup orientation="horizontal" className="max-h-full">
            <ResizablePanel id="api-keys-main" min="100px">
              {/* Like the Tasks page: the table fills the rest of the panel and scrolls both ways, so
                  its horizontal scrollbar sits at the bottom of the page even when it has few rows. */}
              <div className="flex h-full min-w-0 flex-col overflow-hidden">
                {/* The dialog wraps both triggers so it stays mounted when creating the first key swaps
                    the empty state for the table: the new key is only shown once, in this dialog. */}
                <NewApiKeyDialog
                  open={createApiKeyOpen}
                  onOpenChange={(open) => {
                    setCreateApiKeyOpen(open);
                    if (open) revalidator.revalidate();
                  }}
                  availableTasks={availableTasks}
                  presets={presets}
                  capabilityCatalogue={capabilityCatalogue}
                  isRbacPluginAvailable={isRbacPluginAvailable}
                  canManagePresets={canManagePresets}
                  allowPrivateIpRanges={allowPrivateIpRanges}
                  environment={apiKeyEnvironmentLabel}
                >
                  {(openCreateApiKey) => (
                    <>
                      <div className="flex h-fit shrink-0 flex-wrap items-center justify-end gap-2 px-2 py-2">
                        <EnvironmentVariablesDialog
                          environment={apiKeyEnvironmentLabel}
                          envBlock={envBlock}
                          secretKeyPlaceholder={keyPlaceholder}
                          canWrite={canWriteApiKeys}
                          onCreateApiKey={openCreateApiKey}
                        />
                        {canRevokePublicTokens ? (
                          <RevokePublicTokensDialog
                            canWrite={canWriteApiKeys}
                            actionPath={`${listPath}${location.search}`}
                            environment={apiKeyEnvironmentLabel}
                          />
                        ) : null}
                        <RevokedFilter checked={showRevoked} />
                        {showCreateApiKeyPrompt ? null : (
                          <NewApiKeyButton canWrite={canWriteApiKeys} variant="primary/small" />
                        )}
                      </div>
                      <DuplicatedApiKeyDialog
                        duplicated={duplicated}
                        environment={apiKeyEnvironmentLabel}
                        onDismiss={dismiss}
                      />

                      <Table containerClassName="min-h-0 flex-1">
                        <ApiKeyTableHeader
                          showRevoked={showRevoked}
                          showSecretKey={!isShowingInspector}
                        />
                        <TableBody>
                          {rootApiKey ? (
                            <TableRow isSelected={isRootSelected}>
                              <TableCell
                                to={rowPath(ROOT_API_KEY_PARAM)}
                                isSelected={isRootSelected}
                                isTabbableCell
                              >
                                <div className="flex items-center gap-1.5">
                                  {rootApiKey.name}
                                  {rootApiKey.isLegacyFormat ? (
                                    <LegacyBadge tooltip="Replace with API keys you can revoke one at a time." />
                                  ) : null}
                                </div>
                              </TableCell>
                              {isShowingInspector ? null : (
                                <TableCell isSelected={isRootSelected}>
                                  <div className="flex items-center gap-1">
                                    <span className="font-mono">{rootApiKey.obfuscated}</span>
                                    <InfoIconTooltip
                                      disableHoverableContent
                                      content={`Root keys are masked but still work. Create a new API key instead${chooseAccessHint}.`}
                                      contentClassName="max-w-xs"
                                    />
                                  </div>
                                </TableCell>
                              )}
                              <TableCell
                                to={rowPath(ROOT_API_KEY_PARAM)}
                                isSelected={isRootSelected}
                              >
                                <ApiKeyStatusCombo status="ACTIVE" className="text-xs" />
                              </TableCell>
                              <TableCell
                                to={rowPath(ROOT_API_KEY_PARAM)}
                                isSelected={isRootSelected}
                              >
                                <ApiKeyAccessCell label="No restrictions" />
                              </TableCell>
                              <TableCell
                                to={rowPath(ROOT_API_KEY_PARAM)}
                                isSelected={isRootSelected}
                              >
                                <ApiKeyAllowedIps ranges={[]} />
                              </TableCell>
                              <TableCell
                                to={rowPath(ROOT_API_KEY_PARAM)}
                                isSelected={isRootSelected}
                              >
                                –
                              </TableCell>
                              <TableCell
                                to={rowPath(ROOT_API_KEY_PARAM)}
                                isSelected={isRootSelected}
                              >
                                –
                              </TableCell>
                              <TableCell
                                to={rowPath(ROOT_API_KEY_PARAM)}
                                isSelected={isRootSelected}
                              >
                                <NotTracked />
                              </TableCell>
                              <TableCell
                                to={rowPath(ROOT_API_KEY_PARAM)}
                                isSelected={isRootSelected}
                              >
                                Never
                              </TableCell>
                              {showRevoked ? (
                                <TableCell
                                  to={rowPath(ROOT_API_KEY_PARAM)}
                                  isSelected={isRootSelected}
                                >
                                  –
                                </TableCell>
                              ) : null}
                              <TableCellMenu
                                isSelected={isRootSelected}
                                isSticky
                                className="w-32"
                                hiddenButtons={
                                  rootKeyDeletion && (
                                    <DeleteRootKey
                                      {...rootKeyDeletion}
                                      environment={apiKeyEnvironmentLabel}
                                      actionPath={`${listPath}${location.search}`}
                                    />
                                  )
                                }
                                popoverContent={
                                  canWriteApiKeys || auditLog ? (
                                    <>
                                      <ViewApiKeyActivityMenuItem
                                        auditLog={auditLog}
                                        to={activityPath(rootApiKey.auditLogCredential)}
                                      />
                                      {canWriteApiKeys ? (
                                        <RegenerateApiKeyModal
                                          id={environment.keyEnvironmentId}
                                          title={environmentFullTitle(apiKeyEnvironmentLabel)}
                                          hasVercelIntegration={hasVercelIntegration}
                                          isDevelopment={environment.type === "DEVELOPMENT"}
                                          appearance="menu"
                                        />
                                      ) : null}
                                    </>
                                  ) : null
                                }
                              />
                            </TableRow>
                          ) : null}

                          {quarantinedRootApiKeys.map((previous) => (
                            <TableRow key={previous.id} isSelected={isRootSelected}>
                              <TableCell
                                to={rowPath(ROOT_API_KEY_PARAM)}
                                isSelected={isRootSelected}
                                isTabbableCell
                              >
                                Previous root API key
                              </TableCell>
                              {isShowingInspector ? null : (
                                <TableCell
                                  to={rowPath(ROOT_API_KEY_PARAM)}
                                  isSelected={isRootSelected}
                                >
                                  <span className="font-mono">{previous.obfuscated}</span>
                                </TableCell>
                              )}
                              <TableCell
                                to={rowPath(ROOT_API_KEY_PARAM)}
                                isSelected={isRootSelected}
                              >
                                <QuarantinedStatus until={previous.quarantineExpiresAt} />
                              </TableCell>
                              <TableCell
                                to={rowPath(ROOT_API_KEY_PARAM)}
                                isSelected={isRootSelected}
                              >
                                <ApiKeyAccessCell label="Trigger tasks" />
                              </TableCell>
                              {[0, 1, 2].map((cell) => (
                                <TableCell
                                  key={cell}
                                  to={rowPath(ROOT_API_KEY_PARAM)}
                                  isSelected={isRootSelected}
                                >
                                  –
                                </TableCell>
                              ))}
                              <TableCell
                                to={rowPath(ROOT_API_KEY_PARAM)}
                                isSelected={isRootSelected}
                              >
                                {previous.lastUsedAt ? (
                                  <DateTime date={previous.lastUsedAt} includeSeconds={false} />
                                ) : (
                                  "Not since replaced"
                                )}
                              </TableCell>
                              <TableCell
                                to={rowPath(ROOT_API_KEY_PARAM)}
                                isSelected={isRootSelected}
                              >
                                <DateTime
                                  date={previous.quarantineExpiresAt}
                                  includeSeconds={false}
                                />
                              </TableCell>
                              {showRevoked ? (
                                <TableCell
                                  to={rowPath(ROOT_API_KEY_PARAM)}
                                  isSelected={isRootSelected}
                                >
                                  –
                                </TableCell>
                              ) : null}
                              <TableCellMenu
                                isSelected={isRootSelected}
                                isSticky
                                className="w-32"
                                popoverContent={
                                  <RevokePreviousRootApiKeyButton
                                    id={previous.id}
                                    obfuscated={previous.obfuscated}
                                    canWrite={canWriteApiKeys}
                                  />
                                }
                              />
                            </TableRow>
                          ))}

                          {apiKeys.map((apiKey) => {
                            const status = apiKeyStatus({
                              revokedAt: apiKey.revokedAt,
                              expiresAt: apiKey.expiresAt,
                              quarantineExpiresAt: apiKey.quarantineExpiresAt,
                              now: loadedAt,
                            });
                            const isActive = status === "ACTIVE";
                            const isQuarantined = status === "QUARANTINED";
                            const path = rowPath(apiKey.id);
                            const isSelected = apiKeyParam === apiKey.id;

                            return (
                              <TableRow
                                key={apiKey.id}
                                disabled={!isActive && !isQuarantined}
                                isSelected={isSelected}
                              >
                                <TableCell to={path} isSelected={isSelected} isTabbableCell>
                                  <ApiKeyNameCell
                                    name={apiKey.name}
                                    note={apiKey.description}
                                    className="max-w-[14rem]"
                                  />
                                </TableCell>
                                {isShowingInspector ? null : (
                                  <TableCell to={path} isSelected={isSelected}>
                                    <span className="font-mono">{apiKey.obfuscated}</span>
                                  </TableCell>
                                )}
                                <TableCell to={path} isSelected={isSelected}>
                                  {apiKey.revokedAt ? (
                                    <SimpleTooltip
                                      asChild
                                      disableHoverableContent
                                      button={
                                        // A span trigger, not a button, inside the row's link.
                                        <span>
                                          <ApiKeyStatusCombo status={status} className="text-xs" />
                                        </span>
                                      }
                                      content={
                                        <>
                                          Revoked{" "}
                                          <DateTime date={apiKey.revokedAt} showTooltip={false} />
                                        </>
                                      }
                                    />
                                  ) : isQuarantined && apiKey.quarantineExpiresAt ? (
                                    <QuarantinedStatus until={apiKey.quarantineExpiresAt} />
                                  ) : (
                                    <ApiKeyStatusCombo status={status} className="text-xs" />
                                  )}
                                </TableCell>
                                <TableCell to={path} isSelected={isSelected}>
                                  <ApiKeyAccessCell
                                    label={apiKey.access.label}
                                    taskIdentifiers={apiKey.access.taskIdentifiers}
                                    usesTaskSelection={apiKey.access.usesTaskSelection}
                                    isCustom={apiKey.access.isCustom}
                                    capabilities={apiKey.access.capabilities}
                                    unmatchedScopes={apiKey.access.unmatchedScopes}
                                    catalogue={capabilityCatalogue}
                                    presets={presets}
                                    hasDrift={apiKey.access.drift.length > 0}
                                    readsAllEnvVars={isActive && apiKey.access.readsAllEnvVars}
                                  />
                                </TableCell>
                                <TableCell to={path} isSelected={isSelected}>
                                  <ApiKeyAllowedIps ranges={apiKey.allowedIpRanges} />
                                </TableCell>
                                <TableCell to={path} isSelected={isSelected}>
                                  <TruncatedText
                                    text={apiKeyCreator(apiKey)}
                                    className="block max-w-[10rem]"
                                  />
                                </TableCell>
                                <TableCell to={path} isSelected={isSelected}>
                                  <DateTime date={apiKey.createdAt} includeSeconds={false} />
                                </TableCell>
                                <TableCell to={path} isSelected={isSelected}>
                                  <ApiKeyLastUsed
                                    lastUsedAt={apiKey.lastUsedAt}
                                    lastUsedIp={apiKey.lastUsedIp}
                                  />
                                </TableCell>
                                <TableCell to={path} isSelected={isSelected}>
                                  {isQuarantined && apiKey.quarantineExpiresAt ? (
                                    <DateTime
                                      date={apiKey.quarantineExpiresAt}
                                      includeSeconds={false}
                                    />
                                  ) : apiKey.expiresAt ? (
                                    (apiKeyExpiryEndDay(apiKey.expiresAt) ?? (
                                      <DateTime date={apiKey.expiresAt} includeTime={false} />
                                    ))
                                  ) : (
                                    "Never"
                                  )}
                                </TableCell>
                                {showRevoked ? (
                                  <TableCell to={path} isSelected={isSelected}>
                                    {apiKey.revokedAt ? (
                                      <DateTime date={apiKey.revokedAt} includeTime={false} />
                                    ) : (
                                      "–"
                                    )}
                                  </TableCell>
                                ) : null}
                                <TableCellMenu
                                  isSelected={isSelected}
                                  isSticky
                                  className="w-32"
                                  // oxlint-disable-next-line react/no-unstable-nested-components -- Render prop: the menu primitive passes its close handler so duplicating dismisses the menu.
                                  popoverContent={(close) =>
                                    isActive ? (
                                      <ApiKeyRowMenu>
                                        <ViewApiKeyActivityMenuItem
                                          auditLog={auditLog}
                                          to={activityPath(`key:${apiKey.id}`)}
                                        />
                                        {canEditAccess ? (
                                          <Button
                                            variant="small-menu-item"
                                            LeadingIcon={PencilSquareIcon}
                                            fullWidth
                                            textAlignLeft
                                            className="w-full px-1.5 py-[0.9rem]"
                                            onClick={() => editAccess(apiKey)}
                                          >
                                            Edit access…
                                          </Button>
                                        ) : null}
                                        <DuplicateApiKeyMenuItem
                                          canWrite={canWriteApiKeys}
                                          isDuplicating={isDuplicating}
                                          onDuplicate={() => {
                                            close();
                                            duplicate(apiKey.id);
                                          }}
                                        />
                                        <EditApiKeyIpRangesButton
                                          id={apiKey.id}
                                          name={apiKey.name}
                                          ranges={apiKey.allowedIpRanges}
                                          lastUsedIp={apiKey.lastUsedIp}
                                          canWrite={canWriteApiKeys}
                                          allowPrivateIpRanges={allowPrivateIpRanges}
                                        />
                                        <EditApiKeyNoteButton
                                          id={apiKey.id}
                                          name={apiKey.name}
                                          note={apiKey.description}
                                          canWrite={canWriteApiKeys}
                                          appearance="menu"
                                        />
                                        <RevokeApiKeyButton
                                          id={apiKey.id}
                                          name={apiKey.name}
                                          canWrite={canWriteApiKeys}
                                        />
                                      </ApiKeyRowMenu>
                                    ) : status === "EXPIRED" || isQuarantined ? (
                                      // Expired keys can't be changed, but revoking takes them off the list.
                                      // A quarantined key can't be changed either; revoking stops it now.
                                      <ApiKeyRowMenu>
                                        <ViewApiKeyActivityMenuItem
                                          auditLog={auditLog}
                                          to={activityPath(`key:${apiKey.id}`)}
                                        />
                                        <RevokeApiKeyButton
                                          id={apiKey.id}
                                          name={apiKey.name}
                                          canWrite={canWriteApiKeys}
                                        />
                                      </ApiKeyRowMenu>
                                    ) : auditLog ? (
                                      <ApiKeyRowMenu>
                                        <ViewApiKeyActivityMenuItem
                                          auditLog={auditLog}
                                          to={activityPath(`key:${apiKey.id}`)}
                                        />
                                      </ApiKeyRowMenu>
                                    ) : null
                                  }
                                />
                              </TableRow>
                            );
                          })}

                          {showCreateApiKeyPrompt ? (
                            <TableBlankRow
                              colSpan={(showRevoked ? 11 : 10) - (isShowingInspector ? 1 : 0)}
                            >
                              <div className="flex flex-col items-center justify-center gap-y-4 py-8">
                                <div className="flex flex-col items-center gap-y-1">
                                  <Header2>Create an API key for your backend</Header2>
                                  <Paragraph variant="small">
                                    {`Create an API key so your backend can authenticate with trigger-on-blok${chooseAccessHint}.`}
                                  </Paragraph>
                                </div>
                                <NewApiKeyButton
                                  canWrite={canWriteApiKeys}
                                  variant="primary/medium"
                                />
                              </div>
                            </TableBlankRow>
                          ) : null}
                        </TableBody>
                      </Table>
                      {editing ? (
                        <EditApiKeyAccessDialog
                          key={editing.id}
                          apiKey={editing}
                          uneditableMessage={uneditableApiKeyMessage(
                            apiKeys.find((apiKey) => apiKey.id === editing.id),
                            loadedAt
                          )}
                          open
                          onOpenChange={(open) => {
                            if (!open) setEditing(null);
                          }}
                          availableTasks={availableTasks}
                          presets={presets}
                          capabilityCatalogue={capabilityCatalogue}
                          isRbacPluginAvailable={isRbacPluginAvailable}
                          canManagePresets={canManagePresets}
                          environment={apiKeyEnvironmentLabel}
                          now={loadedAt}
                          cliVersion={envVarAvailabilityCliVersion}
                        />
                      ) : null}
                    </>
                  )}
                </NewApiKeyDialog>
              </div>
            </ResizablePanel>
            <ResizableHandle
              id="api-keys-handle"
              className={collapsibleHandleClassName(isShowingInspector)}
            />
            <ResizablePanel
              id="api-keys-inspector"
              min="450px"
              default="500px"
              className="overflow-hidden"
              collapsible
              collapsed={!isShowingInspector}
              onCollapseChange={() => {}}
              collapsedSize="0px"
              collapseAnimation={RESIZABLE_PANEL_ANIMATION}
            >
              <div className="h-full" style={{ minWidth: 450 }}>
                <Outlet context={outletContext} />
              </div>
            </ResizablePanel>
          </ResizablePanelGroup>
        ) : (
          <MainHorizontallyCenteredContainer className="py-6">
            <PermissionDenied
              message={`With your current role, you can't view the API keys for ${environmentFullTitle(
                apiKeyEnvironmentLabel
              )}.`}
            />
          </MainHorizontallyCenteredContainer>
        )}
      </PageBody>
    </PageContainer>
  );
}

function ApiKeyTableHeader({
  showRevoked,
  showSecretKey,
}: {
  showRevoked: boolean;
  /** Hidden while the inspector is open, which shows it, so Access stays in view. */
  showSecretKey: boolean;
}) {
  return (
    <TableHeader>
      <TableRow>
        <TableHeaderCell>Name</TableHeaderCell>
        {showSecretKey ? <TableHeaderCell>Secret key</TableHeaderCell> : null}
        <TableHeaderCell>Status</TableHeaderCell>
        <TableHeaderCell>Access</TableHeaderCell>
        <TableHeaderCell>Allowed IPs</TableHeaderCell>
        <TableHeaderCell>Created by</TableHeaderCell>
        <TableHeaderCell>Created</TableHeaderCell>
        <TableHeaderCell>Last used</TableHeaderCell>
        <TableHeaderCell>Expiry</TableHeaderCell>
        {showRevoked ? <TableHeaderCell>Revoked</TableHeaderCell> : null}
        <TableHeaderCell className="w-32" hiddenLabel>
          Actions
        </TableHeaderCell>
      </TableRow>
    </TableHeader>
  );
}

function EnvironmentVariablesDialog({
  environment,
  envBlock,
  secretKeyPlaceholder,
  canWrite,
  onCreateApiKey,
}: {
  environment: React.ComponentProps<typeof EnvironmentCombo>["environment"];
  envBlock: string;
  secretKeyPlaceholder: string;
  canWrite: boolean;
  onCreateApiKey: () => void;
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="secondary/small">How to set env vars</Button>
      </DialogTrigger>
      <DialogContent className="max-w-xl">
        <DialogHeader className="flex flex-row items-center gap-1.5">
          Set environment variables
          <EnvironmentCombo
            environment={environment}
            className="text-base"
            iconClassName="size-5"
          />
        </DialogHeader>
        <div className="flex flex-col gap-3 pt-3">
          {environment.type === "DEVELOPMENT" ? (
            <Callout variant="info">
              Every team member gets their own dev API keys. Make sure you're using one from this
              page, otherwise you will trigger runs on your team member's machine.
            </Callout>
          ) : null}
          <Paragraph>
            Set these in the app that triggers your tasks, so the SDK can authenticate with
            trigger-on-blok. Replace <InlineCode variant="small">{secretKeyPlaceholder}</InlineCode>{" "}
            with one of your API keys. Its full value is only shown when you create it.
          </Paragraph>
          <CodeBlock
            language="javascript"
            code={envBlock}
            showOpenInModal={false}
            showLineNumbers={false}
          />
          <FormButtons
            cancelButton={
              <DialogClose asChild>
                <Button variant="secondary/medium">Close</Button>
              </DialogClose>
            }
            confirmButton={
              <DialogClose asChild>
                <Button
                  variant="primary/medium"
                  LeadingIcon={PlusIcon}
                  disabled={!canWrite}
                  tooltip={canWrite ? undefined : "You don't have permission to create API keys"}
                  onClick={onCreateApiKey}
                >
                  Create API key
                </Button>
              </DialogClose>
            }
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RevokedFilter({ checked }: { checked: boolean }) {
  const [, setSearchParams] = useSearchParams();

  return (
    <Switch
      checked={checked}
      onCheckedChange={(showRevoked) => {
        setSearchParams((searchParams) => {
          if (showRevoked) {
            searchParams.set("showRevoked", "true");
          } else {
            searchParams.delete("showRevoked");
          }
          return searchParams;
        });
      }}
      label="Show revoked"
      variant="secondary/small"
    />
  );
}

function NewApiKeyButton({
  canWrite,
  variant,
}: {
  canWrite: boolean;
  variant: "primary/small" | "primary/medium";
}) {
  return (
    <DialogTrigger asChild>
      <Button
        variant={variant}
        LeadingIcon={PlusIcon}
        shortcut={{ key: "n" }}
        disabled={!canWrite}
        tooltip={canWrite ? undefined : "You don't have permission to create API keys"}
      >
        Create API key
      </Button>
    </DialogTrigger>
  );
}

/** Root keys don't record their use; only a quarantined previous root key does. */
function NotTracked() {
  return (
    <div className="flex items-center gap-1 text-text-dimmed">
      Not tracked
      <InfoIconTooltip
        disableHoverableContent
        content="Root keys don't record when they're used. API keys do."
        contentClassName="max-w-xs"
      />
    </div>
  );
}

/** The menu primitive pads a node itself, but not what a render function returns. */
function ApiKeyRowMenu({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col gap-1 p-1">{children}</div>;
}
