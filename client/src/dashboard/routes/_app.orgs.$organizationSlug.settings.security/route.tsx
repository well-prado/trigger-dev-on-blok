// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.settings.security/route.tsx.
import { PageBody, PageContainer } from "~/components/layout/AppLayout";
import { Callout } from "~/components/primitives/Callout";
import { NavBar, PageTitle } from "~/components/primitives/PageHeader";
import { Select, SelectItem } from "~/components/primitives/Select";
import { SettingsContainer, SettingsHeader, SettingsRow, SettingsSection } from "~/components/primitives/SettingsLayout";
import { Switch } from "~/components/primitives/Switch";
import { TextLink } from "~/components/primitives/TextLink";
import type { RouteData } from "~/data.gen";
import { useFetcher, useTypedLoaderData } from "~/remix";
import { MFA_STEP_UP_ACTIONS, MFA_STEP_UP_WINDOW_MINUTES, type MfaStepUpAction } from "~/utils/mfaStepUp";
import { pageMeta } from "~/utils/pageTitle";
import { accountSecurityPath } from "~/utils/pathBuilder";

export const meta = pageMeta("Security");

const STEP_UP_ACTIONS: Record<MfaStepUpAction, { title: string; description: string }> = {
  environmentVariables: {
    title: "Environment variables",
    description: "Viewing, creating and editing environment variables.",
  },
  accessTokens: {
    title: "Personal access tokens",
    description: "Creating personal access tokens and approving CLI logins.",
  },
  organizationSecurity: {
    title: "Security settings",
    description: "Viewing and changing these MFA settings.",
  },
};

const WINDOW_ITEMS = MFA_STEP_UP_WINDOW_MINUTES.map((minutes) => ({
  value: String(minutes),
  label: minutes === 60 ? "1 hour" : `${minutes} minutes`,
}));

export default function Page() {
  const { mfaRequired, mfaStepUpActions, mfaStepUpWindowMinutes, userHasMfa, readOnly } =
    useTypedLoaderData<RouteData["organizationSettingsSecurity"]>("organizationSettingsSecurity");
  const fetcher = useFetcher();

  const submit = (data: Record<string, string>) => fetcher.submit(data, { method: "post" });

  return (
    <PageContainer>
      <NavBar>
        <PageTitle title="Security" />
      </NavBar>
      <PageBody scrollable={true}>
        <SettingsContainer>
          <SettingsSection>
            <SettingsHeader
              title="Multi-factor authentication"
              description="Require every member of this organization to use multi-factor authentication."
            />
            {readOnly && (
              <Callout variant="info" className="mt-4">
                Only an owner of this organization can change these settings.
              </Callout>
            )}
            <SettingsRow
              title="Require MFA for all members"
              description={
                userHasMfa || mfaRequired ? (
                  "Members without MFA are asked to set it up and can't use the dashboard, CLI or API with their personal access tokens until they do. Members can't turn MFA off."
                ) : (
                  <>
                    Turn on multi-factor authentication for{" "}
                    <TextLink to={accountSecurityPath()}>your own account</TextLink> before
                    requiring it.
                  </>
                )
              }
              action={
                <Switch
                  variant="medium"
                  checked={mfaRequired}
                  disabled={readOnly || (!userHasMfa && !mfaRequired)}
                  onCheckedChange={(enabled) =>
                    submit({ intent: "setRequired", enabled: String(enabled) })
                  }
                />
              }
            />
          </SettingsSection>

          <SettingsSection>
            <SettingsHeader
              title="Actions that require an MFA check"
              description="Members are asked for a code from their authenticator app before these actions. Members without MFA must set it up first."
            />
            {MFA_STEP_UP_ACTIONS.map((stepUpAction) => (
              <SettingsRow
                key={stepUpAction}
                title={STEP_UP_ACTIONS[stepUpAction].title}
                description={STEP_UP_ACTIONS[stepUpAction].description}
                action={
                  <Switch
                    variant="medium"
                    checked={mfaStepUpActions.includes(stepUpAction)}
                    disabled={readOnly}
                    onCheckedChange={(enabled) =>
                      submit({ intent: "setStepUpAction", stepUpAction, enabled: String(enabled) })
                    }
                  />
                }
              />
            ))}
            <SettingsRow
              title="Ask again after"
              description="How long a passed check lasts before members are asked again."
              action={
                <Select
                  value={String(mfaStepUpWindowMinutes)}
                  setValue={(minutes) => submit({ intent: "setWindow", minutes })}
                  items={WINDOW_ITEMS}
                  variant="secondary/small"
                  dropdownIcon
                  disabled={readOnly}
                  placement="bottom-end"
                  text={(value) => WINDOW_ITEMS.find((item) => item.value === value)?.label ?? ""}
                >
                  {(items) =>
                    items.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))
                  }
                </Select>
              }
            />
          </SettingsSection>
        </SettingsContainer>
      </PageBody>
    </PageContainer>
  );
}
