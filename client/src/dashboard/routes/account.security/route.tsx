// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/account.security/route.tsx.
import { MainHorizontallyCenteredContainer, PageBody, PageContainer } from "~/components/layout/AppLayout";
import { Callout } from "~/components/primitives/Callout";
import { Header2 } from "~/components/primitives/Headers";
import { NavBar, PageTitle } from "~/components/primitives/PageHeader";
import { TextLink } from "~/components/primitives/TextLink";
import type { RouteData } from "~/data.gen";
import { useTypedLoaderData } from "~/remix";
import { MfaSetup } from "~/routes/resources.account.mfa.setup/route";
import { SessionDurationSetting } from "~/routes/resources.account.session-duration/SessionDurationSetting";
import { pageMeta } from "~/utils/pageTitle";
import { logoutPath } from "~/utils/pathBuilder";

export const meta = pageMeta("Security");

export default function Page() {
  const { user, sessionDuration, sessionDurationOptions, orgCapSeconds, mfaRequired } =
    useTypedLoaderData<RouteData["accountSecurity"]>("accountSecurity");

  return (
    <PageContainer>
      <NavBar>
        <PageTitle title="Security" />
      </NavBar>

      <PageBody>
        <MainHorizontallyCenteredContainer className="max-w-150 overflow-visible">
          <div className="w-full border-b border-grid-dimmed pb-3">
            <Header2>Security</Header2>
          </div>
          {mfaRequired && !user.mfaEnabledAt ? (
            <Callout variant="warning" className="mt-4">
              Your organization requires multi-factor authentication. Turn it on below to keep using
              trigger-on-blok, or <TextLink to={logoutPath()}>log out</TextLink>.
            </Callout>
          ) : null}
          <div className="w-full border-b border-grid-dimmed py-4">
            <MfaSetup isEnabled={!!user.mfaEnabledAt} isRequired={mfaRequired} />
          </div>
          <div className="w-full border-b border-grid-dimmed py-4">
            <SessionDurationSetting
              currentValue={sessionDuration}
              options={sessionDurationOptions}
              orgCapSeconds={orgCapSeconds}
            />
          </div>
        </MainHorizontallyCenteredContainer>
      </PageBody>
    </PageContainer>
  );
}
