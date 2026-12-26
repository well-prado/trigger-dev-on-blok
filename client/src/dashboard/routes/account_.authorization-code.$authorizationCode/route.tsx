// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/account_.authorization-code.$authorizationCode/route.tsx.
import { CheckCircleIcon } from "@heroicons/react/24/solid";
import { useState } from "react";
import { LoginPageLayout } from "~/components/LoginPageLayout";
import { Button } from "~/components/primitives/Buttons";
import { Callout } from "~/components/primitives/Callout";
import { CheckboxWithLabel } from "~/components/primitives/Checkbox";
import { ClipboardField } from "~/components/primitives/ClipboardField";
import { Header1 } from "~/components/primitives/Headers";
import { Icon } from "~/components/primitives/Icon";
import { Paragraph } from "~/components/primitives/Paragraph";
import { TextLink } from "~/components/primitives/TextLink";
import type { RouteData } from "~/data.gen";
import { Form, useTypedActionData, useTypedLoaderData } from "~/remix";
import { cn } from "~/utils/cn";
import { pageMeta } from "~/utils/pageTitle";

export const meta = pageMeta("Authorize login");

export default function Page() {
  const loaderData = useTypedLoaderData<RouteData["accountAuthorizationCodeAuthorizationCode"]>("accountAuthorizationCodeAuthorizationCode");
  const actionData = useTypedActionData<RouteData["accountAuthorizationCodeAuthorizationCodeAction"]>("accountAuthorizationCodeAuthorizationCodeAction");

  // After the consent POST: success or failure.
  if (actionData) {
    return (
      <AuthShell>
        {actionData.success && actionData.approvalCode ? (
          <div className="flex flex-col gap-4">
            <Header1>Finish logging in</Header1>
            <Paragraph>Paste this code into the terminal where you started the login.</Paragraph>
            <ClipboardField value={actionData.approvalCode} variant="secondary/medium" />
            <Callout variant="warning">
              Never share this code. Anyone who has it can finish this login and act as you.
            </Callout>
          </div>
        ) : actionData.success ? (
          <div>
            <Header1 className="mb-2 flex items-center gap-1">
              <Icon icon={CheckCircleIcon} className="h-6 w-6 text-emerald-500" /> Successfully
              authenticated
            </Header1>
            <Paragraph>
              {getInstructionsForSource(actionData.source, actionData.clientName)}
            </Paragraph>
          </div>
        ) : actionData.oauth ? (
          <OAuthInvalid impersonating={actionData.impersonating} />
        ) : (
          <div>
            <Header1 className="pb-4 font-semibold leading-tight whitespace-nowrap text-2xl">
              Authentication failed
            </Header1>
            <Callout variant="error" className="my-2">
              {actionData.error}
            </Callout>
            <Paragraph spacing>
              There was a problem authenticating you, please try logging in with your CLI again.
            </Paragraph>
          </div>
        )}
      </AuthShell>
    );
  }

  if (loaderData.status === "oauth-invalid") {
    return (
      <AuthShell>
        <OAuthInvalid impersonating={loaderData.impersonating} />
      </AuthShell>
    );
  }

  // Initial GET: invalid/expired code, or the consent prompt.
  if (loaderData.status === "invalid") {
    return (
      <AuthShell>
        <div>
          <Header1 className="pb-4 font-semibold leading-tight whitespace-nowrap text-2xl">
            Authentication failed
          </Header1>
          <Callout variant="error" className="my-2">
            This login link is invalid or has expired.
          </Callout>
          <Paragraph spacing>
            Please try logging in with your CLI again to get a fresh link.
          </Paragraph>
        </div>
      </AuthShell>
    );
  }

  if (loaderData.status === "oauth-consent") {
    return (
      <AuthShell>
        <OAuthConsent {...loaderData} />
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <div className="flex flex-col gap-4">
        <Header1 className="pb-4 font-semibold leading-tight whitespace-nowrap text-2xl">
          Authorize login
        </Header1>
        <Paragraph>{getConsentPrompt(loaderData.source, loaderData.clientName)}</Paragraph>
        <Paragraph variant="small">
          {describeLoginStart(
            loaderData.startedMinutesAgo,
            loaderData.requesterIp,
            loaderData.requesterLocation
          )}
        </Paragraph>
        {loaderData.legacy && (
          <Callout variant="warning">
            This login was started by an outdated version of the Trigger.dev CLI, which can't
            confirm it is running on your computer. Only continue if you just ran a login command
            yourself, and upgrade the CLI afterwards.
          </Callout>
        )}
        <ConsentForm requiresNetworkConfirmation={loaderData.requiresNetworkConfirmation} />
        <Paragraph variant="extra-small">
          Only authorize if you started this login yourself. If you didn't, close this page.
        </Paragraph>
        {loaderData.requesterLocation && (
          <Paragraph variant="extra-small">
            <TextLink href="https://ipinfo.io" target="_blank">
              IP address data powered by IPinfo
            </TextLink>
          </Paragraph>
        )}
        <div className="flex flex-col gap-3 rounded-md border border-grid-bright p-3">
          <div>
            <Paragraph variant="base/bright" className="font-medium">
              {loaderData.account.email}
            </Paragraph>
            {loaderData.account.name && (
              <Paragraph variant="small">{loaderData.account.name}</Paragraph>
            )}
          </div>
          {loaderData.organizations.length === 0 ? (
            <Paragraph variant="small">You're not a member of any organizations yet.</Paragraph>
          ) : (
            <div>
              <Paragraph variant="small">
                This will grant access to the following organizations:
              </Paragraph>
              <ul className="mt-1 list-inside list-disc text-sm text-text-bright">
                {loaderData.organizations.map((organization) => (
                  <li key={organization.id}>{organization.title}</li>
                ))}
                {loaderData.hiddenOrganizationCount > 0 && (
                  <li>and {loaderData.hiddenOrganizationCount} more</li>
                )}
              </ul>
            </div>
          )}
        </div>
      </div>
    </AuthShell>
  );
}

function OAuthInvalid({ impersonating }: { impersonating: boolean }) {
  return (
    <div>
      <Header1 className="pb-4 font-semibold leading-tight whitespace-nowrap text-2xl">
        Authorization failed
      </Header1>
      <Callout variant="error" className="my-2">
        {impersonating
          ? "Authorizing an application is not available while impersonating a user."
          : "This authorization request is invalid, has expired, or was started by a different account."}
      </Callout>
      <Paragraph spacing>Please go back to the application and try connecting again.</Paragraph>
    </div>
  );
}

function OAuthConsent({
  client,
  scopes,
  csrfToken,
  account,
  switchAccountUrl,
}: {
  client: { primary: string; unverified: boolean; selfReported?: string };
  scopes: string[];
  csrfToken: string;
  account: { email: string; name?: string | null };
  switchAccountUrl: string;
}) {
  return (
    <div className="flex flex-col gap-4">
      <Header1 className="pb-4 font-semibold leading-tight whitespace-nowrap text-2xl">
        Authorize application
      </Header1>
      <Paragraph>
        <span className="font-medium text-text-bright">{client.primary}</span> wants to access your
        trigger-on-blok account.
      </Paragraph>
      {client.selfReported && (
        <Paragraph variant="small">Self-reported name: "{client.selfReported}"</Paragraph>
      )}
      {client.unverified && (
        <Callout variant="warning">
          This application is not verified. Only continue if you started this yourself.
        </Callout>
      )}
      <div className="flex flex-col gap-3 rounded-md border border-grid-bright p-3">
        <div>
          <Paragraph variant="small">Signed in as</Paragraph>
          <Paragraph variant="base/bright" className="font-medium">
            {account.email}
          </Paragraph>
          {account.name && <Paragraph variant="small">{account.name}</Paragraph>}
          <Paragraph variant="extra-small">
            Not you? <TextLink href={switchAccountUrl}>Switch account</TextLink>
          </Paragraph>
        </div>
        <div>
          <Paragraph variant="small">This will allow it to:</Paragraph>
          <ul
            className={cn(
              "mt-1 list-inside list-disc text-sm text-text-bright",
              scopes.length > 8 && "sm:columns-2"
            )}
          >
            {scopes.map((scope) => (
              <li key={scope} className="break-inside-avoid">
                {scope}
              </li>
            ))}
          </ul>
          <Paragraph variant="extra-small" className="mt-2">
            Organization owners and admins can change when tools ask for confirmation, or turn off
            MCP access, in Organization settings → Access.
          </Paragraph>
        </div>
      </div>
      <Paragraph variant="extra-small">
        Approving creates an access token that you can review and revoke in your account settings.
      </Paragraph>
      <Form method="post" className="flex flex-col gap-3">
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <Button type="submit" name="decision" value="approve" variant="primary/large" fullWidth>
          Authorize
        </Button>
        <Button type="submit" name="decision" value="deny" variant="secondary/large" fullWidth>
          Deny
        </Button>
      </Form>
    </div>
  );
}

function ConsentForm({ requiresNetworkConfirmation }: { requiresNetworkConfirmation: boolean }) {
  const [confirmed, setConfirmed] = useState(false);

  return (
    <Form method="post" className="flex flex-col gap-3">
      {requiresNetworkConfirmation && (
        <>
          <Callout variant="warning">
            This login was started from a different network than the one you're on now. If someone
            sent you this link, close this page.
          </Callout>
          <CheckboxWithLabel
            name="confirmDifferentNetwork"
            value="on"
            variant="simple/small"
            label="I started this login myself, on another machine"
            onChange={setConfirmed}
          />
        </>
      )}
      <Button
        type="submit"
        variant="primary/large"
        fullWidth
        disabled={requiresNetworkConfirmation && !confirmed}
      >
        Authorize
      </Button>
    </Form>
  );
}

function describeLoginStart(
  startedMinutesAgo: number,
  requesterIp: string | null,
  requesterLocation: string | null
) {
  const when =
    startedMinutesAgo === 0
      ? "just now"
      : `${startedMinutesAgo} minute${startedMinutesAgo === 1 ? "" : "s"} ago`;
  if (!requesterIp) {
    return `This login was started ${when}.`;
  }
  return requesterLocation
    ? `This login was started ${when} from IP address ${requesterIp} (${requesterLocation}).`
    : `This login was started ${when} from IP address ${requesterIp}.`;
}

function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <LoginPageLayout scrollable singleColumn>
      <div className="flex w-full flex-col items-center py-8">{children}</div>
    </LoginPageLayout>
  );
}

const prettyClientNames: Record<string, string> = {
  "claude-code": "Claude Code",
  "cursor-vscode": "Cursor",
  "Visual Studio Code": "VSCode",
  "windsurf-client": "Windsurf",
  "claude-ai": "Claude Desktop",
};

function knownClientName(clientName: string): string | undefined {
  return Object.hasOwn(prettyClientNames, clientName) ? prettyClientNames[clientName] : undefined;
}

function getConsentPrompt(source: string, clientName: string) {
  if (source === "mcp") {
    const pretty = knownClientName(clientName);
    if (pretty) {
      return `Authorize ${pretty} to access your trigger-on-blok account?`;
    }
    return `Authorize this MCP client to access your trigger-on-blok account?`;
  }

  return `Authorize the Trigger.dev CLI to access your account?`;
}

function getInstructionsForSource(source: string, clientName: string) {
  if (source === "mcp") {
    const pretty = knownClientName(clientName);
    return pretty ? `Return to ${pretty} to continue.` : `Return to your MCP client to continue.`;
  }

  return `Return to your terminal to continue.`;
}
