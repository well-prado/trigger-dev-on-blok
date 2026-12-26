// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/invites.tsx.
import { getFormProps, useForm } from "@conform-to/react";
import { EnvelopeIcon } from "@heroicons/react/20/solid";
import simplur from "simplur";
import { z } from "zod";
import { BackgroundWrapper } from "~/components/BackgroundWrapper";
import { AppContainer, MainCenteredContainer } from "~/components/layout/AppLayout";
import { Button } from "~/components/primitives/Buttons";
import { Fieldset } from "~/components/primitives/Fieldset";
import { FormError } from "~/components/primitives/FormError";
import { FormTitle } from "~/components/primitives/FormTitle";
import { Header2 } from "~/components/primitives/Headers";
import { InputGroup } from "~/components/primitives/InputGroup";
import { Paragraph } from "~/components/primitives/Paragraph";
import type { RouteData } from "~/data.gen";
import { Form, useActionData, useTypedLoaderData } from "~/remix";
import { parseWithZod } from "~/utils/conform";
import { pageMeta } from "~/utils/pageTitle";

export const meta = pageMeta("Your invitations");

const schema = z.object({
  inviteId: z.string(),
  organizationId: z.string().optional(),
});

export default function Page() {
  const { invites } = useTypedLoaderData<RouteData["invites"]>("invites");
  const lastSubmission = useActionData();

  const [form, _fields] = useForm({
    id: "accept-invite",
    // TODO: type this
    lastResult: lastSubmission as any,
    onValidate({ formData }) {
      return parseWithZod(formData, { schema });
    },
  });

  return (
    <AppContainer className="bg-background-deep">
      <BackgroundWrapper>
        <MainCenteredContainer
          variant="onboarding"
          className="max-w-104 rounded-lg border border-grid-bright bg-background-dimmed p-5 shadow-lg"
        >
          <div>
            <FormTitle
              LeadingIcon={
                <EnvelopeIcon className="size-6 text-cyan-500 system:text-text-bright" />
              }
              className="mb-0 text-sky-500 system:text-text-bright"
              title={simplur`You have ${invites.length} new invitation[|s]`}
            />
            <FormError>{form.errors}</FormError>
            {invites.map((invite) => (
              <Form key={invite.id} method="post" {...getFormProps(form)}>
                <Fieldset>
                  <InputGroup className="flex items-center justify-between border-b border-background-bright py-4">
                    <div className="flex flex-col gap-y-0.5 overflow-hidden">
                      <Header2 className="truncate">{invite.organization.title}</Header2>
                      <Paragraph variant="small" className="truncate">
                        Invited by {invite.inviter.displayName ?? invite.inviter.email}
                      </Paragraph>
                      <input name="inviteId" type="hidden" value={invite.id} />
                      <input name="organizationId" type="hidden" value={invite.organizationId} />
                    </div>
                    <div className="flex flex-col gap-y-1">
                      <Button type="submit" name="intent" value="accept" variant={"primary/small"}>
                        Accept
                      </Button>
                      <Button
                        type="submit"
                        name="intent"
                        value="decline"
                        variant={"secondary/small"}
                      >
                        Decline
                      </Button>
                    </div>
                  </InputGroup>
                </Fieldset>
              </Form>
            ))}
          </div>
        </MainCenteredContainer>
      </BackgroundWrapper>
    </AppContainer>
  );
}
