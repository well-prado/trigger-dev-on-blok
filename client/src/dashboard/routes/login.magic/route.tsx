// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/login.magic/route.tsx.
import { ArrowLeftIcon } from "@heroicons/react/20/solid";
import { InboxArrowDownIcon } from "@heroicons/react/24/solid";
import { LoginPageLayout } from "~/components/LoginPageLayout";
import { Button, LinkButton } from "~/components/primitives/Buttons";
import { Fieldset } from "~/components/primitives/Fieldset";
import { FormButtons } from "~/components/primitives/FormButtons";
import { FormError } from "~/components/primitives/FormError";
import { Header1 } from "~/components/primitives/Headers";
import { Paragraph } from "~/components/primitives/Paragraph";
import type { RouteData } from "~/data.gen";
import { Form, useTypedLoaderData, type MetaFunction } from "~/remix";
import { keepFlashedErrorOnTimezoneSave } from "~/utils/flashedErrorRevalidation";

export const shouldRevalidate = keepFlashedErrorOnTimezoneSave;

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
    { title: `Login to trigger-on-blok` },
    {
      name: "viewport",
      content: "width=device-width,initial-scale=1",
    },
  ];
};

export default function LoginMagicLinkPage() {
  const { magicLinkError, email } = useTypedLoaderData<RouteData["loginMagic"]>("loginMagic");

  return (
    <LoginPageLayout>
      <Form method="post">
        <div className="flex flex-col items-center justify-center">
          <Header1 className="pb-6 text-center text-xl font-normal leading-7 md:text-xl lg:text-2xl">
            We've sent you a magic link!
          </Header1>
          <Fieldset className="flex w-full flex-col items-center gap-y-2">
            <InboxArrowDownIcon className="mb-4 h-12 w-12 text-indigo-500" />
            <Paragraph className="mb-6 text-center">
              {email ? (
                <>
                  We emailed a magic link to <span className="text-text-bright">{email}</span> to
                  log you in to your account.
                </>
              ) : (
                "We emailed you a magic link to log you in to your account."
              )}
            </Paragraph>
            {magicLinkError && <FormError>{magicLinkError}</FormError>}
            <FormButtons
              cancelButton={
                <Button
                  type="submit"
                  name="action"
                  value="reset"
                  variant="minimal/small"
                  LeadingIcon={ArrowLeftIcon}
                  leadingIconClassName="text-text-dimmed group-hover:text-text-bright transition"
                  data-action="re-enter email"
                >
                  Re-enter email
                </Button>
              }
              confirmButton={
                <LinkButton
                  to="/login"
                  variant="minimal/small"
                  data-action="log in using another option"
                >
                  Log in using another option
                </LinkButton>
              }
            />
          </Fieldset>
        </div>
      </Form>
    </LoginPageLayout>
  );
}
