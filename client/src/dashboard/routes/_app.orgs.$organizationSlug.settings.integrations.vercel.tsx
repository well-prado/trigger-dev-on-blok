// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.settings.integrations.vercel.tsx.
import { Cog6ToothIcon } from "@heroicons/react/24/outline";
import { DialogClose } from "@radix-ui/react-dialog";
import { ProjectConnectSelect } from "~/components/integrations/ProjectConnectSelect";
import { VercelLogo } from "~/components/integrations/VercelLogo";
import { PageBody, PageContainer } from "~/components/layout/AppLayout";
import { Button, LinkButton } from "~/components/primitives/Buttons";
import { CopyableText } from "~/components/primitives/CopyableText";
import { DateTime } from "~/components/primitives/DateTime";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "~/components/primitives/Dialog";
import { FormButtons } from "~/components/primitives/FormButtons";
import { Header2 } from "~/components/primitives/Headers";
import { NavBar, PageTitle } from "~/components/primitives/PageHeader";
import { Paragraph } from "~/components/primitives/Paragraph";
import { SettingsContainer, SettingsHeader, SettingsRow, SettingsSection } from "~/components/primitives/SettingsLayout";
import { Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from "~/components/primitives/Table";
import { SimpleTooltip } from "~/components/primitives/Tooltip";
import type { RouteData } from "~/data.gen";
import { useOrganization } from "~/hooks/useOrganizations";
import { Form, useActionData, useNavigation, useTypedLoaderData } from "~/remix";
import { pageMeta } from "~/utils/pageTitle";
import { v3ProjectSettingsIntegrationsPath } from "~/utils/pathBuilder";

export const meta = pageMeta("Vercel integration");

export default function VercelIntegrationPage() {
  const {
    organization,
    vercelIntegration,
    connectedProjects,
    teamId,
    installationId,
    canManageVercel,
  } = useTypedLoaderData<RouteData["organizationSettingsIntegrationsVercel"]>("organizationSettingsIntegrationsVercel");
  const actionData = useActionData<RouteData["organizationSettingsIntegrationsVercelAction"]>("organizationSettingsIntegrationsVercelAction");
  const navigation = useNavigation();
  const isUninstalling =
    navigation.state === "submitting" && navigation.formData?.get("intent") === "uninstall";

  const { projects } = useOrganization();

  if (!vercelIntegration) {
    return (
      <PageContainer>
        <NavBar>
          <PageTitle title="Vercel integration" />
        </NavBar>
        <PageBody>
          <div className="flex h-full flex-col items-center justify-center gap-3">
            <VercelLogo className="mb-2 size-16 text-secondary" />
            <Header2>No Vercel integration found</Header2>
            <Paragraph className="max-w-md text-center text-text-dimmed">
              Your organization doesn't have a Vercel integration. Configure it in your projects
              integrations page.
            </Paragraph>
            {projects.length > 0 ? (
              <ProjectConnectSelect
                projects={projects}
                configurePathFor={(project) =>
                  v3ProjectSettingsIntegrationsPath(organization, project, { slug: "prod" })
                }
              />
            ) : null}
          </div>
        </PageBody>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <NavBar>
        <PageTitle title="Vercel integration" />
      </NavBar>
      <PageBody>
        <SettingsContainer>
          <SettingsSection>
            <SettingsHeader title="Overview" />
            {teamId ? (
              <SettingsRow
                title="Vercel team ID"
                action={
                  <CopyableText
                    value={teamId}
                    className="font-mono text-sm font-medium text-text-bright"
                  />
                }
              />
            ) : null}
            {installationId ? (
              <SettingsRow
                title="Installation ID"
                action={
                  <CopyableText
                    value={installationId}
                    className="font-mono text-sm font-medium text-text-bright"
                  />
                }
              />
            ) : null}
            <SettingsRow
              title="Installed"
              action={
                <span className="text-sm text-text-bright">
                  <DateTime date={vercelIntegration.createdAt} />
                </span>
              }
            />
            <SettingsRow
              title="Remove integration"
              align="end"
              action={
                <div className="flex flex-col items-end gap-1">
                  <Dialog>
                    <DialogTrigger asChild>
                      <Button
                        variant="danger/small"
                        disabled={isUninstalling || !canManageVercel}
                        tooltip={
                          canManageVercel
                            ? undefined
                            : "You don't have permission to manage the Vercel integration"
                        }
                      >
                        Remove integration…
                      </Button>
                    </DialogTrigger>
                    <DialogContent>
                      <DialogHeader>
                        <DialogTitle>Remove Vercel integration</DialogTitle>
                      </DialogHeader>
                      <DialogDescription>
                        This will permanently remove the Vercel integration and disconnect all
                        projects. This action cannot be undone.
                      </DialogDescription>
                      <FormButtons
                        confirmButton={
                          <Form method="post">
                            <input type="hidden" name="intent" value="uninstall" />
                            <Button variant="danger/medium" type="submit" disabled={isUninstalling}>
                              {isUninstalling ? "Removing…" : "Remove integration"}
                            </Button>
                          </Form>
                        }
                        cancelButton={
                          <DialogClose asChild>
                            <Button variant="secondary/medium">Cancel</Button>
                          </DialogClose>
                        }
                      />
                    </DialogContent>
                  </Dialog>
                  {actionData?.error ? (
                    <Paragraph variant="small" className="text-error">
                      {actionData.error}
                    </Paragraph>
                  ) : null}
                </div>
              }
            />
          </SettingsSection>

          <SettingsSection>
            <SettingsHeader
              className={connectedProjects.length === 0 ? undefined : "border-b-0"}
              title={`${connectedProjects.length} connected ${
                connectedProjects.length === 1 ? "project" : "projects"
              }`}
            />
            {connectedProjects.length === 0 ? (
              <Paragraph variant="small" className="pt-4 text-text-dimmed">
                No projects are connected to this Vercel integration yet.
              </Paragraph>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHeaderCell>Project name</TableHeaderCell>
                    <TableHeaderCell>Vercel project ID</TableHeaderCell>
                    <TableHeaderCell>Connected</TableHeaderCell>
                    <TableHeaderCell hiddenLabel>Actions</TableHeaderCell>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {connectedProjects.map((projectIntegration) => (
                    <TableRow key={projectIntegration.id}>
                      <TableCell>{projectIntegration.project.name}</TableCell>
                      <TableCell className="font-mono text-xs font-medium text-text-dimmed transition-[color] group-hover/table-row:text-text-bright">
                        {projectIntegration.externalEntityId}
                      </TableCell>
                      <TableCell>
                        <DateTime date={projectIntegration.createdAt} />
                      </TableCell>
                      <TableCell isSticky>
                        <SimpleTooltip
                          asChild
                          disableHoverableContent
                          content="Configure"
                          button={
                            <span className="flex">
                              <LinkButton
                                variant="secondary/small-icon"
                                LeadingIcon={Cog6ToothIcon}
                                aria-label={`Configure ${projectIntegration.project.name}`}
                                className="w-6 min-w-0 px-0"
                                to={v3ProjectSettingsIntegrationsPath(
                                  organization,
                                  projectIntegration.project,
                                  { slug: "prod" }
                                )}
                              />
                            </span>
                          }
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </SettingsSection>
        </SettingsContainer>
      </PageBody>
    </PageContainer>
  );
}
