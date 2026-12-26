// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.playground/route.tsx.
import { BookOpenIcon, ChevronUpDownIcon, CpuChipIcon } from "@heroicons/react/20/solid";
import { CubeSparkleIcon } from "~/assets/icons/CubeSparkleIcon";
import { useDocsLink } from "~/components/DocsPanel";
import { CodeBlock } from "~/components/code/CodeBlock";
import { InlineCode } from "~/components/code/InlineCode";
import { MainCenteredContainer, PageBody, PageContainer } from "~/components/layout/AppLayout";
import { Badge } from "~/components/primitives/Badge";
import { LinkButton } from "~/components/primitives/Buttons";
import { Header2 } from "~/components/primitives/Headers";
import { InfoPanel } from "~/components/primitives/InfoPanel";
import { NavBar, PageTitle } from "~/components/primitives/PageHeader";
import { Paragraph } from "~/components/primitives/Paragraph";
import { Select, SelectItem } from "~/components/primitives/Select";
import { Table, TableBody, TableCell, TableRow } from "~/components/primitives/Table";
import type { RouteData } from "~/data.gen";
import { useEnvironment } from "~/hooks/useEnvironment";
import { useOrganization } from "~/hooks/useOrganizations";
import { useProject } from "~/hooks/useProject";
import { Outlet, useLoaderData, useNavigate, useParams } from "~/remix";
import { pageMeta } from "~/utils/pageTitle";
import { v3PlaygroundAgentPath } from "~/utils/pathBuilder";

export const meta = pageMeta("Playground");

export default function PlaygroundPage() {
  const docsLink = useDocsLink();
  const { agents } = useLoaderData<RouteData["playground"]>("playground");
  const organization = useOrganization();
  const project = useProject();
  const environment = useEnvironment();
  const params = useParams();
  const navigate = useNavigate();
  const selectedAgent = params.agentParam ?? "";
  const selectedAgentType = (() => {
    if (!selectedAgent) return null;
    const agent = agents.find((a) => a.slug === selectedAgent);
    const config = (agent?.config ?? null) as { type?: string } | null;
    return config?.type ?? null;
  })();

  if (agents.length === 0) {
    return (
      <PageContainer>
        <NavBar>
          <PageTitle title="Test" />
        </NavBar>
        <PageBody>
          <MainCenteredContainer className="max-w-2xl">
            <InfoPanel
              title="Create your first agent"
              icon={CpuChipIcon}
              iconClassName="text-indigo-500"
              panelClassName="max-w-2xl"
              accessory={
                <LinkButton
                  {...docsLink("ai-chat/overview")}
                  variant="docs/small"
                  LeadingIcon={BookOpenIcon}
                >
                  Agent docs
                </LinkButton>
              }
            >
              <Paragraph spacing variant="small">
                Test lets you exercise your AI agents with an interactive chat interface, realtime
                streaming, and conversation history.
              </Paragraph>
              <Paragraph spacing variant="small">
                Define a chat agent using <InlineCode variant="small">chat.agent()</InlineCode>:
              </Paragraph>
              <CodeBlock
                code={`import { chat } from "@trigger.dev/sdk/ai";
import { streamText } from "ai";
import { openai } from "@ai-sdk/openai";

export const myAgent = chat.agent({
  id: "my-agent",
  run: async ({ messages, signal }) => {
    return streamText({
      model: openai("gpt-4o"),
      messages,
      abortSignal: signal,
    });
  },
});`}
                showLineNumbers={false}
                showOpenInModal={false}
              />
              <Paragraph variant="small" className="mt-2">
                Deploy your project and your agents will appear here ready to test.
              </Paragraph>
            </InfoPanel>
          </MainCenteredContainer>
        </PageBody>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <NavBar>
        {selectedAgent ? (
          <PageTitle
            title={
              <div className="flex items-center gap-1">
                <Select
                  value={selectedAgent}
                  setValue={(slug) => {
                    if (slug && typeof slug === "string" && slug !== selectedAgent) {
                      navigate(v3PlaygroundAgentPath(organization, project, environment, slug));
                    }
                  }}
                  icon={<CubeSparkleIcon className="mr-1 size-4 text-agents" />}
                  text={(val) => val || undefined}
                  variant="minimal/small"
                  items={agents}
                  filter={(item, search) => item.slug.toLowerCase().includes(search.toLowerCase())}
                  className="-ml-2"
                  dropdownIcon={
                    <ChevronUpDownIcon className="size-4 flex-none text-text-dimmed transition group-hover:text-text-bright group-focus:text-text-bright" />
                  }
                >
                  {(matches) =>
                    matches.map((a) => (
                      <SelectItem key={a.slug} value={a.slug}>
                        <div className="flex items-center gap-2">
                          <CubeSparkleIcon className="size-4 text-agents" />
                          <span className="text-text-bright">{a.slug}</span>
                        </div>
                      </SelectItem>
                    ))
                  }
                </Select>
                {selectedAgentType && (
                  <Badge variant="extra-small">{formatAgentType(selectedAgentType)}</Badge>
                )}
              </div>
            }
          />
        ) : (
          <PageTitle title="Test" />
        )}
      </NavBar>
      <PageBody scrollable={!selectedAgent}>
        {selectedAgent ? (
          <Outlet />
        ) : (
          <MainCenteredContainer className="max-w-xl">
            <div className="flex flex-col gap-4 py-8">
              <Header2>Choose an agent to start a conversation</Header2>
              <Table containerClassName="overflow-hidden rounded-md border-l border-r border-b border-grid-dimmed [&_tbody_tr:last-child]:after:hidden">
                <TableBody>
                  {agents.map((agent) => {
                    const path = v3PlaygroundAgentPath(
                      organization,
                      project,
                      environment,
                      agent.slug
                    );
                    return (
                      <TableRow key={agent.slug}>
                        <TableCell to={path} isTabbableCell>
                          <div className="flex items-center gap-2">
                            <CubeSparkleIcon className="size-5 text-agents" />
                            <span className="text-sm">{agent.slug}</span>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </MainCenteredContainer>
        )}
      </PageBody>
    </PageContainer>
  );
}

function formatAgentType(type: string): string {
  switch (type) {
    case "ai-sdk-chat":
      return "AI SDK Chat";
    default:
      return type;
  }
}
