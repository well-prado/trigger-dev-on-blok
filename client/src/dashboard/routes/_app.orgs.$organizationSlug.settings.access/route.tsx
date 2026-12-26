// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.settings.access/route.tsx.
import { MagnifyingGlassIcon } from "@heroicons/react/20/solid";
import { useState, type ReactNode } from "react";
import { InlineCode } from "~/components/code/InlineCode";
import { PageBody, PageContainer } from "~/components/layout/AppLayout";
import { Callout } from "~/components/primitives/Callout";
import { DateTime } from "~/components/primitives/DateTime";
import { Input } from "~/components/primitives/Input";
import { NavBar, PageTitle } from "~/components/primitives/PageHeader";
import { Paragraph } from "~/components/primitives/Paragraph";
import { SettingsContainer, SettingsHeader, SettingsSection } from "~/components/primitives/SettingsLayout";
import { Switch } from "~/components/primitives/Switch";
import { Table, TableBody, TableCell, TableRow } from "~/components/primitives/Table";
import { SimpleTooltip } from "~/components/primitives/Tooltip";
import type { RouteData, ToolRowData } from "~/data.gen";
import { useFetcher, useTypedLoaderData } from "~/remix";
import { McpAccessSection, Subsection } from "~/routes/_app.orgs.$organizationSlug.settings.access/McpAccessSection";
import { CONNECTIONS_CURSOR_PARAM } from "~/utils/mcpClient";
import { allRunWithoutAsking, areaSubmission, areaSummary, filterAreas } from "~/utils/mcpConfirmationArea";
import { pageMeta } from "~/utils/pageTitle";

export const meta = pageMeta("Access");

export default function Page() {
  const { mcpAccess, areas, readOnly } = useTypedLoaderData<RouteData["organizationSettingsAccess"]>("organizationSettingsAccess");
  const [query, setQuery] = useState("");
  const visible = filterAreas(areas, query);

  return (
    <PageContainer>
      <NavBar>
        <PageTitle title="Access" />
      </NavBar>
      <PageBody scrollable={true}>
        <SettingsContainer>
          <PageSection
            title="MCP server"
            description="Control how members of this organization use the remote MCP server."
          >
            <McpAccessSection
              {...mcpAccess}
              readOnly={readOnly}
              cursorParam={CONNECTIONS_CURSOR_PARAM}
            />
            <div>
              {areas
                .flatMap((area) => area.tools)
                .map((tool) => (
                  <KeepFetcher key={tool.name} fetcherKey={toolFetcherKey(tool.name)} />
                ))}
              {areas.map((area) => (
                <KeepFetcher key={area.area} fetcherKey={areaFetcherKey(area.area)} />
              ))}
              <Subsection
                title="Tool confirmations"
                description="Tools that make changes ask before they run. Turn a tool on to skip that step. Connections made with a personal access token always ask."
                info="Permission checks and all safety checks still apply."
              />
              {readOnly && (
                <Callout variant="info" className="mt-4">
                  Only an owner of this organization can change these settings.
                </Callout>
              )}
              <Input
                variant="medium"
                containerClassName="mt-4"
                icon={MagnifyingGlassIcon}
                placeholder="Filter tools"
                aria-label="Filter tools"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              {visible.length === 0 ? (
                <Paragraph variant="small" className="mt-3 p-4 text-center">
                  No tools match your filter.
                </Paragraph>
              ) : (
                <Table variant="dimmed/no-hover" containerClassName="mt-3">
                  <TableBody>
                    {visible.map((area) => (
                      <AreaRows
                        key={area.area}
                        {...area}
                        allTools={areas.find((a) => a.area === area.area)?.tools ?? area.tools}
                        readOnly={readOnly}
                      />
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          </PageSection>
        </SettingsContainer>
      </PageBody>
    </PageContainer>
  );
}

/** A top-level part of the page; later parts sit beside it. */
function PageSection({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <SettingsSection>
      <SettingsHeader title={title} description={description} />
      {children}
    </SettingsSection>
  );
}

function AreaRows({
  area,
  areaLabel,
  tools,
  allTools,
  readOnly,
}: {
  area: string;
  areaLabel: string;
  tools: ToolRowData[];
  allTools: ToolRowData[];
  readOnly: boolean;
}) {
  const fetcher = useFetcher<RouteData["organizationSettingsAccessAction"]>("organizationSettingsAccessAction", { key: areaFetcherKey(area) });
  const submitted = fetcher.formData?.get("to");
  const checked = submitted ? submitted === "skip" : allRunWithoutAsking(allTools);
  const error = fetchError(fetcher);

  return (
    <>
      <TableRow className="after:left-0">
        <TableCell className="pl-0 text-sm font-medium text-text-bright">
          {areaLabel}
          {error && (
            <Paragraph variant="extra-small" className="font-normal text-error">
              {error}
            </Paragraph>
          )}
        </TableCell>
        <TableCell alignment="right" className="pr-0">
          <div className="flex items-center justify-end gap-3">
            <span className="whitespace-nowrap">{areaSummary(allTools)}</span>
            <Switch
              variant="minimal/warning"
              className="cursor-pointer disabled:cursor-not-allowed"
              aria-label={`${areaLabel}: run all ${allTools.length} tools without asking`}
              checked={checked}
              disabled={readOnly || fetcher.state !== "idle"}
              onCheckedChange={(on) =>
                fetcher.submit(areaSubmission({ area, tools: allTools }, on), {
                  method: "post",
                })
              }
            />
          </div>
        </TableCell>
      </TableRow>
      {tools.map((tool) => (
        <ToolRow key={tool.name} tool={tool} readOnly={readOnly} />
      ))}
    </>
  );
}

const toolFetcherKey = (tool: string) => `mcp-tool-confirmation:${tool}`;
const areaFetcherKey = (area: string) => `mcp-area-confirmation:${area}`;

// Holds a fetcher while a filter hides its row or area, so a save in flight isn't aborted.
function KeepFetcher({ fetcherKey }: { fetcherKey: string }) {
  useFetcher({ key: fetcherKey });
  return null;
}

function fetchError(fetcher: { state: string; data?: unknown }) {
  const data = fetcher.data;
  return fetcher.state === "idle" && data && typeof data === "object" && "error" in data
    ? String(data.error)
    : undefined;
}

function ToolRow({ tool, readOnly }: { tool: ToolRowData; readOnly: boolean }) {
  const fetcher = useFetcher<RouteData["organizationSettingsAccessAction"]>("organizationSettingsAccessAction", { key: toolFetcherKey(tool.name) });
  const submitted = fetcher.formData?.get("to");
  const mode = submitted === "skip" || submitted === "ask" ? submitted : tool.mode;
  const error = fetchError(fetcher);
  const state = mode === "skip" ? "Runs without asking" : "Asks first";

  return (
    <TableRow>
      <TableCell className="w-full max-w-0">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate" title={tool.title}>
            {tool.title}
          </span>
          <InlineCode
            variant="extra-extra-small"
            className="shrink-0 opacity-0 transition-opacity group-hover/table-row:opacity-100 group-focus-within/table-row:opacity-100"
          >
            {tool.name}
          </InlineCode>
        </div>
        {error && (
          <Paragraph variant="extra-small" className="text-error">
            {error}
          </Paragraph>
        )}
      </TableCell>
      <TableCell alignment="right" className="pr-0">
        <div className="flex items-center justify-end gap-3">
          {tool.changedAt ? (
            <SimpleTooltip
              tabbable
              asChild
              button={
                <button
                  type="button"
                  aria-label={`${state}. Last changed${tool.changedBy ? ` by ${tool.changedBy}` : ""}`}
                  className="whitespace-nowrap"
                >
                  {state}
                </button>
              }
              content={
                <>
                  Last changed {tool.changedBy ? `by ${tool.changedBy} ` : ""}on{" "}
                  <DateTime date={tool.changedAt} includeTime={false} />
                </>
              }
            />
          ) : (
            <span className="whitespace-nowrap">{state}</span>
          )}
          <Switch
            variant="minimal/warning"
            className="cursor-pointer disabled:cursor-not-allowed"
            aria-label={`${tool.title}: run without asking`}
            checked={mode === "skip"}
            disabled={readOnly || fetcher.state !== "idle"}
            onCheckedChange={(on) =>
              fetcher.submit(
                {
                  intent: "setToolConfirmation",
                  tool: tool.name,
                  from: mode,
                  to: on ? "skip" : "ask",
                  revision: tool.revision,
                },
                { method: "post" }
              )
            }
          />
        </div>
      </TableCell>
    </TableRow>
  );
}
