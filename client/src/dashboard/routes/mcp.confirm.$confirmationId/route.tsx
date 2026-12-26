// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/mcp.confirm.$confirmationId/route.tsx.
import { LoginPageLayout } from "~/components/LoginPageLayout";
import { Button } from "~/components/primitives/Buttons";
import { CopyButton } from "~/components/primitives/CopyButton";
import { Header1 } from "~/components/primitives/Headers";
import { Paragraph } from "~/components/primitives/Paragraph";
import type { RouteData } from "~/data.gen";
import { Form, useActionData, useLoaderData, useNavigation } from "~/remix";

const TOO_LARGE = "These arguments are too large to review, so this call can't be approved.";

function PreviewBlock({ preview }: { preview: string }) {
  return (
    <div className="relative mb-4 w-full rounded-md border border-grid-bright bg-background-bright">
      <CopyButton value={preview} variant="icon" className="absolute right-2 top-2" />
      <pre
        translate="no"
        className="whitespace-pre-wrap break-all p-3 pr-10 font-mono text-xs leading-relaxed text-text-bright"
      >
        {preview}
      </pre>
    </div>
  );
}

export default function Page() {
  const { tool, target, client, preview, approved, denied, truncated, csrf } =
    useLoaderData<RouteData["mcpConfirmConfirmationId"]>("mcpConfirmConfirmationId");
  const result = useActionData<RouteData["mcpConfirmConfirmationIdAction"]>("mcpConfirmConfirmationIdAction");
  const navigation = useNavigation();

  if (!tool) {
    return (
      <Shell title="Confirmation link is no longer valid">
        <Paragraph className="text-center">
          This link was already used or has expired. Ask your assistant to run the action again to get a new link.
        </Paragraph>
      </Shell>
    );
  }

  if (approved || result?.approved) {
    return (
      <Shell title="Approved">
        <Paragraph spacing className="text-center">
          Approved — return to your client and run the tool again.
        </Paragraph>
      </Shell>
    );
  }

  if (denied || result?.denied) {
    return (
      <Shell title="Denied">
        <Paragraph spacing className="text-center">
          Denied — nothing was run. If you change your mind, ask your assistant again in a minute.
        </Paragraph>
      </Shell>
    );
  }

  return (
    <Shell
      title={
        <>
          Approve "<span translate="no">{tool}</span>"?
        </>
      }
    >
      <Paragraph spacing className="text-center">
        <span translate="no">{client}</span> wants to run <strong translate="no">{tool}</strong> on{" "}
        <span translate="no">{target}</span>.
      </Paragraph>
      <PreviewBlock preview={preview} />
      {truncated ? (
        <Paragraph className="text-center">{TOO_LARGE}</Paragraph>
      ) : (
        <Form method="post" className="flex w-full gap-6">
          <input type="hidden" name="csrf" value={csrf} />
          <Button
            type="submit"
            name="decision"
            value="deny"
            variant="secondary/large"
            fullWidth
            disabled={navigation.state !== "idle"}
          >
            Deny
          </Button>
          <Button
            type="submit"
            name="decision"
            value="approve"
            variant="primary/large"
            fullWidth
            disabled={navigation.state !== "idle"}
          >
            Approve
          </Button>
        </Form>
      )}
    </Shell>
  );
}

function Shell({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  return (
    <LoginPageLayout scrollable singleColumn>
      <div className="flex w-full flex-col items-center py-8 [overflow-wrap:anywhere]">
        <Header1 className="pb-4 text-center font-semibold leading-tight text-2xl">{title}</Header1>
        {children}
      </div>
    </LoginPageLayout>
  );
}
