// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/account.email.confirm.tsx.
import { LoginPageLayout } from "~/components/LoginPageLayout";
import { Button } from "~/components/primitives/Buttons";
import { Header1 } from "~/components/primitives/Headers";
import { Paragraph } from "~/components/primitives/Paragraph";
import type { RouteData } from "~/data.gen";
import { Form, useLoaderData, useNavigation } from "~/remix";

export default function ConfirmEmailChangePage() {
  const { token, email } = useLoaderData<RouteData["accountEmailConfirm"]>("accountEmailConfirm");
  const navigation = useNavigation();

  return (
    <LoginPageLayout>
      <div className="space-y-6">
        <Header1>Confirm your email change</Header1>
        {email ? (
          <>
            <Paragraph>
              Confirm that you want to use <strong>{email}</strong> for your account. If you didn’t
              request this change, close this page.
            </Paragraph>
            <Form method="post">
              <input type="hidden" name="token" value={token} />
              <Button type="submit" variant="primary/medium" disabled={navigation.state !== "idle"}>
                Confirm email change
              </Button>
            </Form>
          </>
        ) : (
          <Paragraph>
            This confirmation link is invalid or has expired. Request a new one.
          </Paragraph>
        )}
      </div>
    </LoginPageLayout>
  );
}
