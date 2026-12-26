// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug_.projects.new/route.tsx.
import { getFormProps, getInputProps, useForm } from "@conform-to/react";
import { FolderIcon } from "@heroicons/react/20/solid";
import { z } from "zod";
import { BackgroundWrapper } from "~/components/BackgroundWrapper";
import { Feedback } from "~/components/Feedback";
import { AppContainer, MainCenteredContainer } from "~/components/layout/AppLayout";
import { Button, LinkButton } from "~/components/primitives/Buttons";
import { Callout } from "~/components/primitives/Callout";
import { Fieldset } from "~/components/primitives/Fieldset";
import { FormButtons } from "~/components/primitives/FormButtons";
import { FormError } from "~/components/primitives/FormError";
import { FormTitle } from "~/components/primitives/FormTitle";
import { Input } from "~/components/primitives/Input";
import { InputGroup } from "~/components/primitives/InputGroup";
import { Label } from "~/components/primitives/Label";
import type { RouteData } from "~/data.gen";
import { Form, useActionData, useNavigation, useTypedLoaderData } from "~/remix";
import { parseWithZod } from "~/utils/conform";
import { pageMeta } from "~/utils/pageTitle";
import { organizationPath } from "~/utils/pathBuilder";

export const meta = pageMeta("New project");

const schema = z.object({
  projectName: z.string().min(3, "Project name must have at least 3 characters").max(50),
  projectVersion: z.enum(["v2", "v3"]),
});

export default function Page() {
  const { organization, message } = useTypedLoaderData<RouteData["organizationProjectsNew"]>("organizationProjectsNew");
  const lastSubmission = useActionData();

  const canCreateV3Projects = organization.isActivated;

  const [form, { projectName, projectVersion }] = useForm({
    id: "create-project",
    lastResult: lastSubmission as any,
    onValidate({ formData }) {
      return parseWithZod(formData, { schema });
    },
  });

  const navigation = useNavigation();
  const isLoading = navigation.state === "submitting" || navigation.state === "loading";

  return (
    <AppContainer className="bg-background-deep">
      <BackgroundWrapper>
        <MainCenteredContainer
          variant="onboarding"
          className="max-w-116 rounded-lg border border-grid-bright bg-background-dimmed p-5 shadow-lg"
        >
          <div>
            <FormTitle
              LeadingIcon={<FolderIcon className="size-7 text-indigo-500" />}
              title="Create a new project"
              description={`This will create a new project in your "${organization.title}" organization.`}
            />
            <Form method="post" {...getFormProps(form)}>
              {message && (
                <Callout variant="success" className="mb-4">
                  {message}
                </Callout>
              )}
              <Fieldset>
                <InputGroup>
                  <Label htmlFor={projectName.id}>
                    Project name <span className="text-text-bright">*</span>
                  </Label>
                  <Input
                    {...getInputProps(projectName, { type: "text" })}
                    placeholder="Your project name"
                    icon={FolderIcon}
                    autoFocus
                  />
                  <FormError id={projectName.errorId}>{projectName.errors}</FormError>
                </InputGroup>
                {canCreateV3Projects ? (
                  <input
                    {...getInputProps(projectVersion, { type: "hidden", value: false })}
                    defaultValue={"v3"}
                  />
                ) : (
                  <input
                    {...getInputProps(projectVersion, { type: "hidden", value: false })}
                    defaultValue={"v2"}
                  />
                )}

                <FormButtons
                  confirmButton={
                    <Button type="submit" variant={"primary/small"} isLoading={isLoading}>
                      Create
                    </Button>
                  }
                  cancelButton={
                    organization.projectsCount > 0 ? (
                      <LinkButton to={organizationPath(organization)} variant={"secondary/small"}>
                        Cancel
                      </LinkButton>
                    ) : undefined
                  }
                />
              </Fieldset>
            </Form>
          </div>
          <Feedback />
        </MainCenteredContainer>
      </BackgroundWrapper>
    </AppContainer>
  );
}
