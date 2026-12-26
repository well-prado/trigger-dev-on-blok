// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.webhooks._index/route.tsx.
import { BookOpenIcon } from "@heroicons/react/20/solid";
import { WebhookIcon } from "~/assets/icons/WebhookIcon";
import { DocsHeaderButton, useDocsLink } from "~/components/DocsPanel";
import { ListPagination } from "~/components/ListPagination";
import { CodeBlock } from "~/components/code/CodeBlock";
import { MainCenteredContainer, PageBody, PageContainer } from "~/components/layout/AppLayout";
import { LinkButton } from "~/components/primitives/Buttons";
import { InfoPanel } from "~/components/primitives/InfoPanel";
import { NavBar, PageAccessories, PageTitle } from "~/components/primitives/PageHeader";
import { Paragraph } from "~/components/primitives/Paragraph";
import { EndpointFilters } from "~/components/webhookEndpoints/v1/EndpointFilters";
import { EndpointsListTable } from "~/components/webhookEndpoints/v1/EndpointsListTable";
import type { RouteData } from "~/data.gen";
import { useTypedLoaderData, type MetaFunction } from "~/remix";

export const meta: MetaFunction = () => [{ title: "Endpoints | Webhooks | Trigger.dev" }];

export default function Page() {
  const data = useTypedLoaderData<RouteData["webhooksIndex"]>("webhooksIndex");

  return (
    <PageContainer>
      <Endpoints data={data} />
    </PageContainer>
  );
}

type EndpointsData = ReturnType<typeof useTypedLoaderData<RouteData["webhooksIndex"]>>;

function Endpoints({ data }: { data: EndpointsData }) {
  const { endpoints, activity, pagination, filterOptions, hasFilters, hasAnyEndpoints } = data;

  return (
    <>
      <NavBar>
        <PageTitle title="Webhooks" />
        <PageAccessories>
          <DocsHeaderButton path="webhooks/overview">Webhooks docs</DocsHeaderButton>
        </PageAccessories>
      </NavBar>
      <PageBody scrollable={false}>
        <div className="grid h-full max-h-full grid-rows-[auto_1fr] overflow-hidden">
          {hasAnyEndpoints || hasFilters ? (
            <>
              <div className="flex items-start justify-between gap-x-2 p-2">
                <EndpointFilters
                  subscribers={filterOptions.subscribers}
                  sources={filterOptions.sources}
                />
                <ListPagination list={{ pagination }} />
              </div>
              <div className="overflow-y-auto scrollbar-thin scrollbar-track-transparent scrollbar-thumb-charcoal-600">
                <EndpointsListTable
                  endpoints={endpoints}
                  activity={activity}
                  hasFilters={hasFilters}
                />
              </div>
            </>
          ) : (
            <div className="row-span-2">
              <NoEndpoints />
            </div>
          )}
        </div>
      </PageBody>
    </>
  );
}

function NoEndpoints() {
  const docsLink = useDocsLink();
  return (
    <MainCenteredContainer className="max-w-2xl">
      <InfoPanel
        title="Declare your first webhook endpoint"
        icon={WebhookIcon}
        iconClassName="text-webhooks"
        panelClassName="max-w-2xl"
        accessory={
          <LinkButton
            {...docsLink("webhooks/overview")}
            variant="docs/small"
            LeadingIcon={BookOpenIcon}
          >
            Webhooks docs
          </LinkButton>
        }
      >
        <Paragraph spacing variant="small">
          An endpoint is one URL you register with a provider. Declare it once, then subscribe
          tasks, agents or channels to it:
        </Paragraph>
        <CodeBlock
          code={`import { webhook, webhooks } from "@trigger.dev/sdk";

export const payments = webhooks.endpoint.define({
  id: "payments",
  source: webhooks.stripe(),
});

export const orders = webhook({
  id: "orders",
  endpoint: payments,
  filter: "event.type == 'checkout.session.completed'",
  onEvent: async ({ event }) => {
    // ...
  },
});`}
          showLineNumbers={false}
        />
        <Paragraph spacing variant="small" className="mt-2">
          Endpoints appear here on your next <code>trigger dev</code> or deploy, a moment after the
          worker registers.
        </Paragraph>
      </InfoPanel>
    </MainCenteredContainer>
  );
}
