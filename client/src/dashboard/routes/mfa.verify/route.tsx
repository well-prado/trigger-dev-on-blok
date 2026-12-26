// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/mfa.verify/route.tsx.
import { REGEXP_ONLY_DIGITS } from "input-otp";
import { ShieldCheckIcon } from "lucide-react";
import React from "react";
import { useState } from "react";
import { BackgroundWrapper } from "~/components/BackgroundWrapper";
import { AppContainer, MainCenteredContainer } from "~/components/layout/AppLayout";
import { Button } from "~/components/primitives/Buttons";
import { Fieldset } from "~/components/primitives/Fieldset";
import { FormButtons } from "~/components/primitives/FormButtons";
import { FormError } from "~/components/primitives/FormError";
import { FormTitle } from "~/components/primitives/FormTitle";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "~/components/primitives/InputOTP";
import type { RouteData } from "~/data.gen";
import { Form, useActionData, useLoaderData, useNavigate, useNavigation, useSubmit } from "~/remix";
import { pageMeta } from "~/utils/pageTitle";

export const meta = pageMeta("Confirm it's you");

export default function MfaVerifyPage() {
  const { organizationTitle } = useLoaderData<RouteData["mfaVerify"]>("mfaVerify");
  const actionData = useActionData<RouteData["mfaVerifyAction"]>("mfaVerifyAction");
  const navigation = useNavigation();
  const navigate = useNavigate();
  const submit = useSubmit();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [mfaCode, setMfaCode] = useState("");
  const isSubmitting = navigation.state !== "idle";

  // A failed attempt clears the code so the next one can be typed straight away.
  React.useEffect(() => {
    if (navigation.state !== "idle" || !actionData?.error) return;
    // oxlint-disable-next-line react/set-state-in-effect -- Resets the input after a failed submission.
    setMfaCode("");
    inputRef.current?.focus();
  }, [navigation.state, actionData]);

  const submitCode = (code: string) => {
    if (isSubmitting) return;
    submit({ mfaCode: code }, { method: "post", replace: true });
  };

  // Back to the page the member was on; a direct visit has no in-app history to go back to.
  const cancel = () => {
    if ((window.history.state?.idx ?? 0) > 0) navigate(-1);
    else navigate("/");
  };

  return (
    <AppContainer className="bg-background-deep">
      <BackgroundWrapper>
        <MainCenteredContainer
          variant="centered"
          className="max-w-104 rounded-lg border border-grid-bright bg-background-dimmed p-5 shadow-lg"
        >
          <FormTitle
            LeadingIcon={<ShieldCheckIcon className="size-7 text-indigo-500" />}
            title="Confirm it's you"
            description={`${organizationTitle ?? "Your organization"} asks for a code from your authenticator app before you continue.`}
          />
          <Form method="post" replace>
            <Fieldset className="flex w-full flex-col items-center gap-y-2">
              <InputOTP
                ref={inputRef}
                maxLength={6}
                value={mfaCode}
                onChange={setMfaCode}
                onComplete={submitCode}
                pattern={REGEXP_ONLY_DIGITS}
                pasteTransformer={(pasted) => pasted.replace(/\D/g, "")}
                autoComplete="one-time-code"
                autoFocus
                variant="large"
                fullWidth
              >
                <InputOTPGroup variant="large" fullWidth>
                  {[0, 1, 2, 3, 4, 5].map((index) => (
                    <InputOTPSlot key={index} index={index} variant="large" fullWidth />
                  ))}
                </InputOTPGroup>
              </InputOTP>
              <input type="hidden" name="mfaCode" value={mfaCode} />
              {typeof actionData?.error === "string" ? <FormError>{actionData.error}</FormError> : null}
            </Fieldset>
            <FormButtons
              className="mt-4"
              confirmButton={
                <Button
                  type="submit"
                  variant="primary/small"
                  disabled={isSubmitting || mfaCode.length !== 6}
                  isLoading={isSubmitting}
                  data-action="verify mfa step-up"
                >
                  Verify
                </Button>
              }
              cancelButton={
                <Button type="button" variant="secondary/small" onClick={cancel}>
                  Cancel
                </Button>
              }
            />
          </Form>
        </MainCenteredContainer>
      </BackgroundWrapper>
    </AppContainer>
  );
}
