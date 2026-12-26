// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/login.mfa/route.tsx.
import { REGEXP_ONLY_DIGITS } from "input-otp";
import React from "react";
import { useState } from "react";
import { LoginPageLayout } from "~/components/LoginPageLayout";
import { Button } from "~/components/primitives/Buttons";
import { Fieldset } from "~/components/primitives/Fieldset";
import { FormError } from "~/components/primitives/FormError";
import { Header1 } from "~/components/primitives/Headers";
import { Input } from "~/components/primitives/Input";
import { InputGroup } from "~/components/primitives/InputGroup";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "~/components/primitives/InputOTP";
import { Paragraph } from "~/components/primitives/Paragraph";
import { Spinner } from "~/components/primitives/Spinner";
import type { RouteData } from "~/data.gen";
import { Form, useNavigation, useSubmit, useTypedLoaderData, type MetaFunction } from "~/remix";

export const meta: MetaFunction = ({ matches }) => {
  const parentMeta = matches
    .flatMap((match) => match.meta ?? [])
    .filter((meta) => {
      if ("title" in meta) return false;
      if ("name" in meta && meta.name === "viewport") return false;
      return true;
    });

  return [
    ...parentMeta,
    { title: `Multi-factor authentication` },
    {
      name: "viewport",
      content: "width=device-width,initial-scale=1",
    },
  ];
};

export default function LoginMfaPage() {
  const data = useTypedLoaderData<RouteData["loginMfa"]>("loginMfa");
  const rawMfaError = "mfaError" in data ? data.mfaError : undefined;
  const navigate = useNavigation();
  const submit = useSubmit();
  const mfaInputRef = React.useRef<HTMLInputElement>(null);
  const [showRecoveryCode, setShowRecoveryCode] = useState(false);
  const [mfaCode, setMfaCode] = useState("");
  const [hideError, setHideError] = useState(false);

  // Clear and refocus the MFA code once a submission settles. A failed attempt redirects back,
  // so the navigation goes submitting -> loading -> idle rather than straight to idle.
  const prevNavigationState = React.useRef(navigate.state);
  React.useEffect(() => {
    if (prevNavigationState.current !== "idle" && navigate.state === "idle") {
      setMfaCode("");
      mfaInputRef.current?.focus();
    }
    prevNavigationState.current = navigate.state;
  }, [navigate.state]);

  const submitMfaCode = (code: string) => {
    if (navigate.state !== "idle") return;
    submit({ action: "verify-mfa", mfaCode: code }, { method: "post" });
  };

  // Reset hideError when a new error appears
  React.useEffect(() => {
    if (rawMfaError) {
      // oxlint-disable-next-line react/set-state-in-effect -- This effect intentionally synchronizes route state after an external or lifecycle change.
      setHideError(false);
    }
  }, [rawMfaError]);

  // Clear error and MFA code when switching between modes
  const handleShowRecoveryCode = (show: boolean) => {
    setShowRecoveryCode(show);
    setHideError(true);
    if (!show) {
      setMfaCode("");
    }
  };

  // Only show error if not explicitly hidden and we have an error
  const mfaError = hideError ? undefined : rawMfaError;

  const isLoading =
    (navigate.state === "loading" || navigate.state === "submitting") &&
    navigate.formAction !== undefined;

  return (
    <LoginPageLayout>
      <Form method="post">
        <div className="flex max-w-xs flex-col items-center justify-center">
          <Header1 className="pb-4 text-center font-semibold leading-7 sm:text-2xl md:text-3xl md:leading-8 lg:text-4xl lg:leading-9">
            Multi-factor authentication
          </Header1>
          {showRecoveryCode ? (
            <>
              <Paragraph className="mb-6 text-center">
                Enter one of your recovery codes to log in.
              </Paragraph>
              <Fieldset className="flex w-full flex-col items-center gap-y-2">
                <InputGroup>
                  <Input
                    type="password"
                    name="recoveryCode"
                    spellCheck={false}
                    placeholder="Enter recovery code"
                    variant="large"
                    required
                    autoFocus
                  />
                </InputGroup>

                <Button
                  name="action"
                  value="verify-recovery"
                  type="submit"
                  variant="primary/large"
                  disabled={isLoading}
                  fullWidth
                  data-action="verify recovery code"
                >
                  {isLoading ? <Spinner className="mr-2 size-5" color="white" /> : null}
                  {isLoading ? <span>Verifying…</span> : <span>Verify</span>}
                </Button>
                {typeof mfaError === "string" && <FormError>{mfaError}</FormError>}
              </Fieldset>
              <Button
                type="button"
                onClick={() => handleShowRecoveryCode(false)}
                variant="minimal/small"
                data-action="use authenticator app"
                className="mt-4"
              >
                Use an authenticator app
              </Button>
            </>
          ) : (
            <>
              <Paragraph variant="base" className="mb-6 text-center">
                Open your authenticator app to get your code. Then enter it below.
              </Paragraph>
              <Fieldset className="flex w-full flex-col items-center gap-y-2">
                <InputOTP
                  ref={mfaInputRef}
                  maxLength={6}
                  value={mfaCode}
                  onChange={(value) => setMfaCode(value)}
                  onComplete={submitMfaCode}
                  pattern={REGEXP_ONLY_DIGITS}
                  pasteTransformer={(pasted) => pasted.replace(/\D/g, "")}
                  autoComplete="one-time-code"
                  autoFocus
                  variant="large"
                  fullWidth
                >
                  <InputOTPGroup variant="large" fullWidth>
                    <InputOTPSlot index={0} variant="large" fullWidth />
                    <InputOTPSlot index={1} variant="large" fullWidth />
                    <InputOTPSlot index={2} variant="large" fullWidth />
                    <InputOTPSlot index={3} variant="large" fullWidth />
                    <InputOTPSlot index={4} variant="large" fullWidth />
                    <InputOTPSlot index={5} variant="large" fullWidth />
                  </InputOTPGroup>
                </InputOTP>
                <input type="hidden" name="mfaCode" value={mfaCode} />

                <Button
                  name="action"
                  value="verify-mfa"
                  type="submit"
                  variant="primary/large"
                  disabled={isLoading || mfaCode.length !== 6}
                  fullWidth
                  data-action="verify mfa code"
                >
                  {isLoading ? <Spinner className="mr-2 size-5" color="white" /> : null}
                  {isLoading ? <span>Verifying…</span> : <span>Verify</span>}
                </Button>
                {typeof mfaError === "string" && <FormError>{mfaError}</FormError>}
              </Fieldset>
              <Button
                type="button"
                onClick={() => handleShowRecoveryCode(true)}
                variant="minimal/small"
                data-action="use recovery code"
                className="mt-4"
              >
                Use a recovery code
              </Button>
            </>
          )}
        </div>
      </Form>
    </LoginPageLayout>
  );
}
