// The pages of the original that this dashboard has, and the name of each here.
const ENV = "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam";

/** `data`: resource routes the page's own code fetches, whose answers need a type. */
type Page = { route: string; page: string; data?: string[] };

const ORG = "routes/_app.orgs.$organizationSlug";
export const PAGES: Page[] = [
  { route: `${ENV}._index`, page: "Tasks/Index" },
  { route: `${ENV}.tasks.standard.$taskParam`, page: "Tasks/Standard" },
  { route: `${ENV}.tasks.scheduled.$taskParam`, page: "Tasks/Scheduled" },
  { route: `${ENV}.tasks.buffered.$taskParam`, page: "Tasks/Buffered" },
  { route: `${ENV}.tasks.scheduled.$taskParam_.schedules.$scheduleParam`, page: "Tasks/Schedule" },
  { route: `${ENV}.agents.$agentParam`, page: "Agents/Show" },
  { route: `${ENV}.playground`, page: "Playground/Index" },
  { route: `${ENV}.playground.$agentParam`, page: "Playground/Agent" },
  { route: `${ENV}.runs._index`, page: "Runs/Index" },
  { route: `${ENV}.runs.$runParam`, page: "Runs/Show" },
  { route: `${ENV}.batches`, page: "Batches/Index" },
  { route: `${ENV}.batches.$batchParam`, page: "Batches/Show" },
  { route: `${ENV}.concurrency`, page: "Queues/Index" },
  { route: `${ENV}.concurrency_.$queueParam`, page: "Queues/Show" },
  { route: `${ENV}.waitpoints.tokens`, page: "Waitpoints/Index" },
  { route: `${ENV}.waitpoints.tokens.$waitpointParam`, page: "Waitpoints/Show" },
  { route: `${ENV}.schedules._index`, page: "Schedules/Index" },
  { route: `${ENV}.schedules.new`, page: "Schedules/New" },
  { route: `${ENV}.schedules.$scheduleParam`, page: "Schedules/Show" },
  { route: `${ENV}.schedules.edit.$scheduleParam`, page: "Schedules/Edit" },
  { route: `${ENV}.deployments`, page: "Deployments/Index" },
  { route: `${ENV}.deployments_.$deploymentParam`, page: "Deployments/Show" },
  { route: `${ENV}.session-upgrades`, page: "SessionUpgrades/Index" },
  { route: `${ENV}.environment-variables`, page: "EnvironmentVariables/Index" },
  { route: `${ENV}.environment-variables.new`, page: "EnvironmentVariables/New" },
  { route: `${ENV}.environment-variables.key.$keyParam`, page: "EnvironmentVariables/Key" },
  { route: `${ENV}.environment-variables.key.$keyParam.new`, page: "EnvironmentVariables/KeyNew" },
  { route: `${ENV}.environment-variables_.compare`, page: "EnvironmentVariables/Compare" },
  { route: `${ENV}.environment-variables_.compare.key.$keyParam`, page: "EnvironmentVariables/CompareKey" },
  { route: `${ENV}.environment-variables_.attention`, page: "EnvironmentVariables/Attention" },
  { route: `${ENV}.environment-variables_.attention.key.$keyParam`, page: "EnvironmentVariables/AttentionKey" },
  { route: `${ENV}.environment-variables_.attention.key.$keyParam.new`, page: "EnvironmentVariables/AttentionKeyNew" },
  { route: `${ENV}.apikeys`, page: "ApiKeys/Index" },
  { route: `${ENV}.apikeys.$apiKeyParam`, page: "ApiKeys/Show" },
  { route: `${ENV}.branches`, page: "Branches/Index" },
  { route: `${ENV}.dev-branches`, page: "Branches/Dev" },
  { route: `${ENV}.errors._index`, page: "Errors/Index" },
  { route: `${ENV}.errors.$fingerprint`, page: "Errors/Show" },
  { route: `${ENV}.alerts`, page: "Alerts/Index" },
  { route: `${ENV}.alerts.new`, page: "Alerts/New" },
  { route: `${ENV}.alerts.channels`, page: "Alerts/Channels" },
  { route: `${ENV}.alerts_.$alertId`, page: "Alerts/Show" },
  { route: `${ENV}.alerts_.legacy`, page: "Alerts/Legacy" },
  { route: `${ENV}.sessions._index`, page: "Sessions/Index" },
  { route: `${ENV}.sessions.$sessionParam`, page: "Sessions/Show" },
  { route: `${ENV}.test`, page: "Test/Index" },
  { route: `${ENV}.test.tasks.$taskParam`, page: "Test/Task" },
  { route: `${ENV}.regions`, page: "Regions/Index" },
  { route: `${ENV}.concurrency-limits`, page: "ConcurrencyLimits/Index" },
  { route: `${ENV}.limits`, page: "Limits/Index" },
  { route: `${ENV}.bulk-actions`, page: "BulkActions/Index" },
  { route: `${ENV}.bulk-actions_.$bulkActionParam`, page: "BulkActions/Show" },
  { route: `${ENV}.logs`, page: "Logs/Index", data: ["routes/resources.orgs.$organizationSlug.projects.$projectParam.env.$envParam.logs.$logId"] },
  { route: `${ENV}.prompts._index`, page: "Prompts/Index" },
  { route: `${ENV}.prompts.$promptSlug`, page: "Prompts/Show" },
  { route: `${ENV}.models._index`, page: "Models/Index" },
  { route: `${ENV}.models.$modelId`, page: "Models/Show" },
  { route: `${ENV}.models.compare`, page: "Models/Compare" },
  { route: `${ENV}.query`, page: "Query/Index" },
  { route: `${ENV}.dashboards._index`, page: "Dashboards/Index" },
  { route: `${ENV}.dashboards.$dashboardKey`, page: "Dashboards/Show" },
  { route: `${ENV}.dashboards.custom.$dashboardId`, page: "Dashboards/Custom" },
  { route: `${ENV}.webhooks._index`, page: "Webhooks/Index" },
  { route: `${ENV}.webhooks.$webhookParam`, page: "Webhooks/Task" },
  { route: `${ENV}.webhooks.endpoints.$endpointParam`, page: "Webhooks/Endpoint" },
  { route: `${ENV}.webhooks.deliveries.$deliveryParam`, page: "Webhooks/Delivery" },
  { route: `${ENV}.settings.general`, page: "Settings/General" },
  { route: `${ENV}.settings.integrations`, page: "Settings/Integrations" },
  { route: `${ORG}.invite`, page: "Organizations/Invite" },
  { route: `${ORG}.settings._index`, page: "Organizations/Settings" },
  { route: `${ORG}.settings.team`, page: "Organizations/Team" },
  { route: `${ORG}.settings.projects`, page: "Organizations/Projects" },
  { route: `${ORG}_.projects.new`, page: "Projects/New" },
  { route: "routes/_app.orgs.new", page: "Organizations/New" },
  { route: "routes/account._index", page: "Account/Profile" },
  { route: "routes/account.security", page: "Account/Security" },
  { route: "routes/account.tokens", page: "Account/Tokens" },
  { route: "routes/account.email.confirm", page: "Account/Email" },
  { route: "routes/account_.authorization-code.$authorizationCode", page: "CliLogins/Show" },
  { route: "routes/mcp.confirm.$confirmationId", page: "Mcp/Confirm" },
  { route: "routes/confirm-basic-details", page: "Account/Welcome" },
  { route: "routes/invites", page: "Invites/Index" },
  { route: "routes/login._index", page: "Auth/Login" },
  { route: "routes/login.magic", page: "Auth/Magic" },
  { route: "routes/login.mfa", page: "Auth/Mfa" },
  { route: "routes/mfa.setup", page: "Account/MfaSetup" },
  { route: "routes/mfa.verify", page: "Account/MfaVerify" },
  { route: `${ORG}.settings.security`, page: "Organizations/Security" },
  { route: `${ORG}.settings.access`, page: "Organizations/Access" },
  { route: `${ORG}.settings.roles`, page: "Organizations/Roles" },
  { route: `${ORG}.settings.integrations.slack`, page: "Organizations/Slack" },
  { route: `${ORG}.settings.integrations.vercel`, page: "Organizations/Vercel" },
];

/** The prop a route's data comes in: `waitpoints.tokens.$waitpointParam` is `waitpointsTokensWaitpointParam`, `runs._index` is `runsIndex`. */
export function routeKey(id: string): string {
  if (id === "root") return "root";
  if (id === ENV) return "environment";
  const name = id
    .replace(ENV, "")
    .replace("routes/_app.orgs.$organizationSlug.projects.$projectParam", "project")
    .replace("routes/_app.orgs.$organizationSlug", "organization")
    .replace(/^routes\//, "");
  if (name === "._index") return "tasks";
  const words = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
  return words.map((w, i) => (i ? w[0]!.toUpperCase() + w.slice(1) : w)).join("");
}

/**
 * Changes to what was written, each with its reason. The converter fails when a text is no longer
 * there exactly once, so a new version of the original shows it.
 */
export const PATCHES: { file: string; from: string; to: string; why: string }[] = [
  {
    file: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.concurrency/route.tsx",
    from: "to={v3BillingPath(organization, \"concurrency\")}\n                    variant",
    to: "to={concurrencyLimitsPath(organization, project, env)}\n                    variant",
    why: "There are no plans here to buy more with: an owner or an admin sets the limit on its page.",
  },
  {
    file: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.concurrency/route.tsx",
    from: "to={v3BillingPath(organization, \"concurrency\")}\n                      variant",
    to: "to={concurrencyLimitsPath(organization, project, env)}\n                      variant",
    why: "As above.",
  },
  {
    file: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.settings/route.tsx",
    from: "  const matches = useMatches();\n",
    to: "  const matches = useMatches();\n  if (matches.at(-1)?.id.endsWith(\".settings.integrations\")) return \"Integrations\";\n",
    why: "The original names the page in the `handle` of its route, which only Remix reads.",
  },
  {
    file: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.concurrency-limits/route.tsx",
    from: "<NotUpgradable environments={environments} />",
    to: "<NotUpgradable environments={environments} canManage={canManageBilling} />",
    why: "The original sells more concurrency in its cloud, and its self-hosted page fails for want of a plan. Here an owner or an admin sets it.",
  },
  {
    file: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.concurrency-limits/route.tsx",
    from: "function NotUpgradable({ environments }: { environments: EnvironmentWithConcurrency[] }) {",
    to: "function NotUpgradable({ environments, canManage }: { environments: EnvironmentWithConcurrency[]; canManage: boolean }) {",
    why: "As above.",
  },
  {
    file: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.concurrency-limits/route.tsx",
    from: "<TableCell alignment=\"right\">{environment.maximumConcurrencyLimit}</TableCell>",
    to: "<TableCell alignment=\"right\">\n                  <EnvironmentLimit key={environment.maximumConcurrencyLimit} environment={environment} canManage={canManage} />\n                </TableCell>",
    why: "As above.",
  },
  {
    file: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.concurrency-limits/route.tsx",
    from: "import { EnvironmentCombo } from \"~/components/environments/EnvironmentLabel\";",
    to: "import { EnvironmentCombo } from \"~/components/environments/EnvironmentLabel\";\nimport { EnvironmentLimit } from \"~/components/environments/EnvironmentLimit\";",
    why: "As above.",
  },
  {
    file: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.logs/route.tsx",
    from: "retentionLimitDays, requestFilterState } =",
    to: "retentionLimitDays } =",
    why: "The address and what was found for it come together, so the list is always that of the address shown.",
  },
  {
    file: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.logs/route.tsx",
    from: "  const analytics = useLogsSearchAnalytics(",
    to: "  const shown = useLocation();\n  const requestFilterState = logsFilterState(shown.pathname, shown.search);\n  const analytics = useLogsSearchAnalytics(",
    why: "As above.",
  },
  {
    file: "components/primitives/Select.tsx",
    from: "(value ?? placeholder)",
    to: "(value || placeholder)",
    why: "This version of Ariakit gives a select with nothing chosen an empty text, which hid the placeholder.",
  },
  {
    file: "routes/_app.orgs.$organizationSlug.settings.team/route.tsx",
    from: "cloneElement(triggerButton, {",
    to: "cloneElement(triggerButton as React.ReactElement<{ disabled: boolean; tooltip: string }>, {",
    why: "React 19 no longer takes the props of an element it knows nothing of.",
  },
  {
    file: "components/alerts/AlertHealthQueriesChart.tsx",
    from: "=> React.ReactElement;",
    to: "=> React.ReactElement<SVGElement>;",
    why: "The same, for the ticks of a chart.",
  },
  {
    file: "components/primitives/DateField.tsx",
    from: "createCalendar(name)",
    to: "createCalendar(name as Parameters<typeof createCalendar>[0])",
    why: "The version of react-aria for React 19 lists the names of its calendars.",
  },
  {
    file: "routes/account._index/route.tsx",
    from: `          <div className="flex min-h-16 w-full items-center border-b border-grid-dimmed">
            <div className="flex w-full items-center justify-between gap-4">
              <div className={cn("flex-1", SETTINGS_ROW_TITLE_GAP)}>
                <Label>Ask Trigger chat</Label>
                <SettingsRowDescription>
                  Set the default position the chat opens in. Currently: {currentChatModeLabel}
                </SettingsRowDescription>
              </div>
              <div className="flex flex-none items-center">
                <ChatOpenModePicker value={desiredChatOpenMode} onChange={pickChatOpenMode} />
              </div>
            </div>
          </div>
`,
    to: "",
    why: "Trigger.dev's AI assistant is a service of its cloud, so there is no chat to place.",
  },
  {
    file: "routes/mfa.verify/route.tsx",
    from: "{actionData?.error ? <FormError>{actionData.error}</FormError> : null}",
    to: `{typeof actionData?.error === "string" ? <FormError>{actionData.error}</FormError> : null}`,
    why: "A refusal of the server itself, as too many tries, comes by field and is said in a toast.",
  },
  {
    file: "routes/_app.orgs.$organizationSlug.settings.security/route.tsx",
    from: "You're impersonating this organization, so these settings are read-only.",
    to: "Only an owner of this organization can change these settings.",
    why: "Nobody impersonates anybody here, and roles are always on.",
  },
  {
    file: "routes/_app.orgs.$organizationSlug.settings.access/route.tsx",
    from: "You're impersonating this organization, so these settings are read-only.",
    to: "Only an owner of this organization can change these settings.",
    why: "Nobody impersonates anybody here, and roles are always on.",
  },
  {
    file: "components/SetupCommands.tsx",
    from: "function useApiUrlArg() {",
    to: "/** Without it a CLI that never signed in here goes to Trigger.dev's own cloud. The original leaves it out of `dev` and `deploy`. */\nexport function useApiUrlArg() {",
    why: "The original leaves out the address of the server, and a CLI that never signed in here would go to Trigger.dev's own cloud.",
  },
  {
    file: "components/SetupCommands.tsx",
    from: "trigger.dev@${cliTag} login\" (it opens",
    to: "trigger.dev@${cliTag} login${apiUrlArg}\" (it opens",
    why: "As above.",
  },
  {
    file: "components/SetupCommands.tsx",
    from: "trigger.dev@${cliTag} dev\" and confirm",
    to: "trigger.dev@${cliTag} dev${apiUrlArg}\" and confirm",
    why: "As above.",
  },
  {
    file: "components/SetupCommands.tsx",
    from: "export function TriggerDevStepV3({ title }: TabsProps) {\n  const triggerCliTag = useTriggerCliTag();\n",
    to: "export function TriggerDevStepV3({ title }: TabsProps) {\n  const triggerCliTag = useTriggerCliTag();\n  const apiUrlArg = useApiUrlArg();\n  const devCommand = [`trigger.dev@${triggerCliTag} dev`, apiUrlArg].filter(Boolean).join(\" \");\n",
    why: "As above.",
  },
  {
    file: "components/SetupCommands.tsx",
    from: "`npx trigger.dev@${triggerCliTag} dev`",
    to: "`npx ${devCommand}`",
    why: "As above.",
  },
  {
    file: "components/SetupCommands.tsx",
    from: "`pnpm dlx trigger.dev@${triggerCliTag} dev`",
    to: "`pnpm dlx ${devCommand}`",
    why: "As above.",
  },
  {
    file: "components/SetupCommands.tsx",
    from: "`yarn dlx trigger.dev@${triggerCliTag} dev`",
    to: "`yarn dlx ${devCommand}`",
    why: "As above.",
  },
  {
    file: "components/SetupCommands.tsx",
    from: "  const environmentFlag = getEnvironmentFlag();\n",
    to: "  const environmentFlag = getEnvironmentFlag();\n  const apiUrlArg = useApiUrlArg();\n  const deployCommand = [`trigger.dev@${triggerCliTag} deploy${environmentFlag}`, apiUrlArg].filter(Boolean).join(\" \");\n",
    why: "As above.",
  },
  {
    file: "components/SetupCommands.tsx",
    from: "`npx trigger.dev@${triggerCliTag} deploy${environmentFlag}`",
    to: "`npx ${deployCommand}`",
    why: "As above.",
  },
  {
    file: "components/SetupCommands.tsx",
    from: "`pnpm dlx trigger.dev@${triggerCliTag} deploy${environmentFlag}`",
    to: "`pnpm dlx ${deployCommand}`",
    why: "As above.",
  },
  {
    file: "components/SetupCommands.tsx",
    from: "`yarn dlx trigger.dev@${triggerCliTag} deploy${environmentFlag}`",
    to: "`yarn dlx ${deployCommand}`",
    why: "As above.",
  },
  {
    file: "components/runs/v3/NotStarted.tsx",
    from: "import { VersionLabel } from \"~/components/versions/VersionLabel\";",
    to: "import { useApiUrlArg } from \"~/components/SetupCommands\";\nimport { VersionLabel } from \"~/components/versions/VersionLabel\";",
    why: "As above.",
  },
  {
    file: "components/runs/v3/NotStarted.tsx",
    from: "  const waitingPath = useWaitingPath(runFriendlyId);\n",
    to: "  const apiUrlArg = useApiUrlArg();\n  const waitingPath = useWaitingPath(runFriendlyId);\n",
    why: "As above.",
  },
  {
    file: "components/runs/v3/NotStarted.tsx",
    from: "<Command command={deployCommand(view.environmentType)}",
    to: "<Command command={[deployCommand(view.environmentType), apiUrlArg].filter(Boolean).join(\" \")}",
    why: "As above.",
  },
  {
    file: "routes/mcp.confirm.$confirmationId/route.tsx",
    from: "  if (approved || result?.approved) {",
    to: "  if (!tool) {\n    return (\n      <Shell title=\"Confirmation link is no longer valid\">\n        <Paragraph className=\"text-center\">\n          This link was already used or has expired. Ask your assistant to run the action again to get a new link.\n        </Paragraph>\n      </Shell>\n    );\n  }\n\n  if (approved || result?.approved) {",
    why: "The original shows this from the `ErrorBoundary` of its route, which only Remix reads.",
  },
];

/** The files where the original says its name of the server a person is on, which here is not theirs. The SDK and the CLI are, and keep it. */
export const RENAMED = [
  "components/DevPresence.tsx",
  "components/BlankStatePanels.tsx",
  "components/alerts/AlertChannelForm.tsx",
  "components/deployments/SkewProtectionThreshold.tsx",
  "components/environments/RegenerateApiKeyModal.tsx",
  "components/errors/ConfigureErrorAlerts.tsx",
  "components/runs/v3/NotStarted.tsx",
  "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.alerts.new/route.tsx",
  "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.apikeys/route.tsx",
  "routes/account.security/route.tsx",
  "routes/account_.authorization-code.$authorizationCode/route.tsx",
  "routes/confirm-basic-details.tsx",
  "routes/login._index/route.tsx",
  "routes/login.magic/route.tsx",
  "routes/mfa.setup/route.tsx",
  "routes/resources.orgs.$organizationSlug.projects.$projectParam.env.$envParam.runs.$runParam.spans.$spanParam/route.tsx",
];
