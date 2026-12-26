// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.waitpoints.tokens/route.tsx.
import { NoWaitpointTokens } from "~/components/BlankStatePanels";
import { DocsHeaderButton } from "~/components/DocsPanel";
import { ListPagination } from "~/components/ListPagination";
import { AdminDebugTooltip } from "~/components/admin/debugTooltip";
import { WhenAgentUnavailable } from "~/components/dashboard-agent/WhenAgentUnavailable";
import { MainCenteredContainer, PageBody, PageContainer } from "~/components/layout/AppLayout";
import { ClipboardField } from "~/components/primitives/ClipboardField";
import { CopyableText } from "~/components/primitives/CopyableText";
import { DateTime } from "~/components/primitives/DateTime";
import { NavBar, PageAccessories, PageTitle } from "~/components/primitives/PageHeader";
import { Paragraph } from "~/components/primitives/Paragraph";
import { RESIZABLE_PANEL_ANIMATION, ResizableHandle, ResizablePanel, ResizablePanelGroup, collapsibleHandleClassName } from "~/components/primitives/Resizable";
import { Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from "~/components/primitives/Table";
import { SimpleTooltip } from "~/components/primitives/Tooltip";
import { RunTag } from "~/components/runs/v3/RunTag";
import { WaitpointStatusCombo } from "~/components/runs/v3/WaitpointStatus";
import { WaitpointTokenFilters } from "~/components/runs/v3/WaitpointTokenFilters";
import type { RouteData } from "~/data.gen";
import { useEnvironment } from "~/hooks/useEnvironment";
import { useOrganization } from "~/hooks/useOrganizations";
import { useProject } from "~/hooks/useProject";
import { Outlet, useParams, useTypedLoaderData } from "~/remix";
import { pageMeta } from "~/utils/pageTitle";
import { v3WaitpointTokenPath } from "~/utils/pathBuilder";

export const meta = pageMeta("Waitpoint tokens");

export default function Page() {
  const {
    success: _success,
    tokens,
    pagination,
    hasFilters,
    hasAnyTokens,
    filters,
  } = useTypedLoaderData<RouteData["waitpointsTokens"]>("waitpointsTokens");

  const organization = useOrganization();
  const project = useProject();
  const environment = useEnvironment();

  const { waitpointParam } = useParams();
  const isShowingWaitpoint = !!waitpointParam;

  return (
    <PageContainer>
      <NavBar>
        <PageTitle title="Waitpoint Tokens" />
        <PageAccessories>
          <AdminDebugTooltip />
          <WhenAgentUnavailable>
            <DocsHeaderButton path="/wait">Waitpoints docs</DocsHeaderButton>
          </WhenAgentUnavailable>
        </PageAccessories>
      </NavBar>
      <PageBody scrollable={false}>
        {!hasAnyTokens ? (
          <MainCenteredContainer className="max-w-md">
            <NoWaitpointTokens />
          </MainCenteredContainer>
        ) : (
          <ResizablePanelGroup orientation="horizontal" className="max-h-full">
            <ResizablePanel id="waitpoint-tokens-main" min={"100px"}>
              <div className="grid max-h-full grid-rows-[auto_1fr] overflow-hidden">
                <div className="flex items-start justify-between gap-x-2 p-2">
                  <WaitpointTokenFilters hasFilters={hasFilters} />
                  <div className="flex items-center justify-end gap-x-2">
                    <ListPagination list={{ pagination }} />
                  </div>
                </div>
                <div className="grid h-fit max-h-full min-h-full grid-rows-[1fr] overflow-x-auto">
                  <Table containerClassName="border-t">
                    <TableHeader>
                      <TableRow>
                        <TableHeaderCell className="w-[1%]">Created</TableHeaderCell>
                        <TableHeaderCell className="w-[20%]">ID</TableHeaderCell>
                        <TableHeaderCell className="w-[20%]">Callback URL</TableHeaderCell>
                        <TableHeaderCell className="w-[20%]">Status</TableHeaderCell>
                        <TableHeaderCell className="w-[20%]">Completed</TableHeaderCell>
                        <TableHeaderCell className="w-[20%]">Idempotency Key</TableHeaderCell>
                        <TableHeaderCell className="w-[20%]">Tags</TableHeaderCell>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {tokens.length > 0 ? (
                        tokens.map((token) => {
                          const ttlExpired =
                            token.idempotencyKeyExpiresAt &&
                            token.idempotencyKeyExpiresAt < new Date();

                          const path = v3WaitpointTokenPath(
                            organization,
                            project,
                            environment,
                            token,
                            filters
                          );
                          const rowIsSelected = waitpointParam === token.id;

                          return (
                            <TableRow
                              key={token.id}
                              className={rowIsSelected ? "bg-grid-dimmed" : undefined}
                            >
                              <TableCell to={path}>
                                <span className="opacity-60">
                                  <DateTime date={token.createdAt} />
                                </span>
                              </TableCell>
                              <TableCell to={path}>
                                <CopyableText value={token.id} className="font-mono" />
                              </TableCell>
                              <TableCell to={path}>
                                <ClipboardField value={token.url} variant={"secondary/small"} />
                              </TableCell>
                              <TableCell to={path}>
                                <WaitpointStatusCombo status={token.status} className="text-xs" />
                              </TableCell>
                              <TableCell to={path}>
                                {token.completedAt ? <DateTime date={token.completedAt} /> : "–"}
                              </TableCell>
                              <TableCell to={path}>
                                {token.idempotencyKey ? (
                                  token.idempotencyKeyExpiresAt ? (
                                    <SimpleTooltip
                                      content={
                                        <>
                                          <DateTime date={token.idempotencyKeyExpiresAt} />
                                          {ttlExpired ? (
                                            <span className="text-xs opacity-50"> (expired)</span>
                                          ) : null}
                                        </>
                                      }
                                      buttonClassName={ttlExpired ? "opacity-50" : undefined}
                                      button={token.idempotencyKey}
                                    />
                                  ) : (
                                    token.idempotencyKey
                                  )
                                ) : (
                                  "–"
                                )}
                              </TableCell>
                              <TableCell to={path} actionClassName="py-1">
                                <div className="flex gap-1">
                                  {token.tags.map((tag) => <RunTag key={tag} tag={tag} />) || "–"}
                                </div>
                              </TableCell>
                            </TableRow>
                          );
                        })
                      ) : (
                        <TableRow>
                          <TableCell colSpan={6}>
                            <div className="grid place-items-center py-6 text-text-dimmed">
                              <Paragraph>No waitpoint tokens found</Paragraph>
                            </div>
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </div>
              </div>
            </ResizablePanel>
            <ResizableHandle
              id="waitpoint-tokens-handle"
              className={collapsibleHandleClassName(isShowingWaitpoint)}
            />
            <ResizablePanel
              id="waitpoint-tokens-inspector"
              min="450px"
              default="500px"
              className="overflow-hidden"
              collapsible
              collapsed={!isShowingWaitpoint}
              onCollapseChange={() => {}}
              collapsedSize="0px"
              collapseAnimation={RESIZABLE_PANEL_ANIMATION}
            >
              <div className="h-full" style={{ minWidth: 450 }}>
                <Outlet />
              </div>
            </ResizablePanel>
          </ResizablePanelGroup>
        )}
      </PageBody>
    </PageContainer>
  );
}
