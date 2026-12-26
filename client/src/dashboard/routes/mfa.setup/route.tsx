// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/mfa.setup/route.tsx.
import { ShieldCheckIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { BackgroundWrapper } from "~/components/BackgroundWrapper";
import { AppContainer, MainCenteredContainer } from "~/components/layout/AppLayout";
import { FormTitle } from "~/components/primitives/FormTitle";
import { Paragraph } from "~/components/primitives/Paragraph";
import { Spinner } from "~/components/primitives/Spinner";
import { TextLink } from "~/components/primitives/TextLink";
import type { RouteData } from "~/data.gen";
import { useTypedLoaderData, type ShouldRevalidateFunction } from "~/remix";
import { MfaQrCodeForm, MfaRecoveryCodesForm } from "~/routes/resources.account.mfa.setup/MfaSetupDialog";
import { useMfaSetup } from "~/routes/resources.account.mfa.setup/useMfaSetup";
import { pageMeta } from "~/utils/pageTitle";
import { logoutPath } from "~/utils/pathBuilder";

export const meta = pageMeta("Set up multi-factor authentication");

// Turning MFA on would make the loader redirect away before the recovery codes are shown.
export const shouldRevalidate: ShouldRevalidateFunction = () => false;

export default function Page() {
  const { redirectTo, organizationTitle } = useTypedLoaderData<RouteData["mfaSetup"]>("mfaSetup");
  const { state, actions } = useMfaSetup(false);

  // A fresh secret per page view; the ref stops a double effect from minting two.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    actions.enableMfa();
  }, [actions]);

  const recoveryCodes = state.recoveryCodes?.length ? state.recoveryCodes : undefined;

  return (
    <AppContainer className="bg-background-deep">
      <BackgroundWrapper>
        <MainCenteredContainer
          variant="centered"
          className="max-w-116 rounded-lg border border-grid-bright bg-background-dimmed p-5 shadow-lg"
        >
          <FormTitle
            LeadingIcon={<ShieldCheckIcon className="size-7 text-indigo-500" />}
            title={recoveryCodes ? "Recovery codes" : "Set up multi-factor authentication"}
            description={
              recoveryCodes
                ? undefined
                : `${organizationTitle ?? "Your organization"} requires multi-factor authentication. Set it up to keep using trigger-on-blok.`
            }
            className="mb-0"
          />

          {recoveryCodes ? (
            <MfaRecoveryCodesForm
              recoveryCodes={recoveryCodes}
              onContinue={() => actions.saveRecoveryCodes(redirectTo)}
            />
          ) : state.setupData ? (
            <MfaQrCodeForm
              setupData={state.setupData}
              error={state.error}
              isSubmitting={state.isSubmitting}
              onValidate={actions.validateTotp}
            />
          ) : (
            <div className="flex justify-center py-16">
              <Spinner className="size-6" />
            </div>
          )}

          {recoveryCodes ? null : (
            <Paragraph variant="small" className="pt-3 text-center">
              Not the right account? <TextLink to={logoutPath()}>Log out</TextLink>
            </Paragraph>
          )}
        </MainCenteredContainer>
      </BackgroundWrapper>
    </AppContainer>
  );
}
