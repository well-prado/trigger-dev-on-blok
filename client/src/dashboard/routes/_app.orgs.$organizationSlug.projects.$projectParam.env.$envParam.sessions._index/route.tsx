// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.sessions._index/route.tsx.
import { QuestionMarkIcon } from "~/assets/icons/QuestionMarkIcon";
import { SessionsNone } from "~/components/BlankStatePanels";
import { DocsHeaderButton } from "~/components/DocsPanel";
import { ListPagination } from "~/components/ListPagination";
import { AdminDebugTooltip } from "~/components/admin/debugTooltip";
import { InlineCode } from "~/components/code/InlineCode";
import { WhenAgentUnavailable } from "~/components/dashboard-agent/WhenAgentUnavailable";
import { MainCenteredContainer, PageBody } from "~/components/layout/AppLayout";
import { NavBar, PageAccessories, PageTitle } from "~/components/primitives/PageHeader";
import { Paragraph } from "~/components/primitives/Paragraph";
import { SimpleTooltip } from "~/components/primitives/Tooltip";
import { SessionFilters } from "~/components/sessions/v1/SessionFilters";
import { SessionsTable } from "~/components/sessions/v1/SessionsTable";
import type { RouteData } from "~/data.gen";
import { useTypedLoaderData } from "~/remix";
import { pageMeta } from "~/utils/pageTitle";

export const meta = pageMeta("Sessions");

export default function Page() {
  const list = useTypedLoaderData<RouteData["sessionsIndex"]>("sessionsIndex");

  return (
    <>
      <NavBar>
        <PageTitle title="Sessions" accessory={<SessionsHelpTooltip />} />
        <PageAccessories>
          <AdminDebugTooltip />
          <WhenAgentUnavailable>
            <DocsHeaderButton path="ai-chat/sessions">Sessions docs</DocsHeaderButton>
          </WhenAgentUnavailable>
        </PageAccessories>
      </NavBar>
      <PageBody scrollable={false}>
        {!list.hasAnySessions ? (
          <MainCenteredContainer className="max-w-md">
            <SessionsNone />
          </MainCenteredContainer>
        ) : (
          <div className="grid h-full max-h-full grid-rows-[auto_1fr] overflow-hidden">
            <div className="flex items-start justify-between gap-x-2 p-2">
              <SessionFilters hasFilters={list.hasFilters} possibleTasks={list.possibleTasks} />
              <div className="flex items-center justify-end gap-x-2">
                <ListPagination list={{ pagination: list.pagination }} />
              </div>
            </div>
            <SessionsTable
              sessions={list.sessions}
              filters={list.filters}
              hasFilters={list.hasFilters}
            />
          </div>
        )}
      </PageBody>
    </>
  );
}

function SessionsHelpTooltip() {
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
            <Paragraph variant="small/bright">What is a session?</Paragraph>
            <Paragraph variant="small" className="mt-1">
              A session is a stateful execution of an agent, with two-way streaming and durable
              compute. A single session can have multiple runs associated with it, so one
              conversation can span many task triggers. The input stream carries incoming user
              messages, and the output stream carries everything the agent produces, including AI
              generation parts (text, reasoning, tool calls, etc.) and any custom data parts your
              task emits.
            </Paragraph>
          </div>
          <div className="flex flex-col gap-2.5 border-t border-grid-dimmed pt-3">
            <div>
              <Paragraph variant="small/bright">
                <InlineCode>chat.agent</InlineCode>
              </Paragraph>
              <Paragraph variant="small" className="mt-1">
                The high-level chat building block. Built on sessions and handles the chat turn loop
                for you. Use it for chat apps and conversational AI experiences.
              </Paragraph>
            </div>
            <div>
              <Paragraph variant="small/bright">
                <InlineCode>sessions.start()</InlineCode>
              </Paragraph>
              <Paragraph variant="small" className="mt-1">
                The raw sessions API. Use it for non-chat patterns like agent inboxes, approval
                flows, or server-to-server streaming where you need a durable bi-directional
                channel.
              </Paragraph>
            </div>
          </div>
        </div>
      }
    />
  );
}
