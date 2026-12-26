// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.settings.general/route.tsx.
import { getFormProps, getInputProps, useForm } from "@conform-to/react";
import { ExclamationTriangleIcon, FolderIcon, TrashIcon } from "@heroicons/react/20/solid";
import { useState } from "react";
import { z } from "zod";
import { InlineCode } from "~/components/code/InlineCode";
import { MainHorizontallyCenteredContainer } from "~/components/layout/AppLayout";
import { Button } from "~/components/primitives/Buttons";
import { ClipboardField } from "~/components/primitives/ClipboardField";
import { Fieldset } from "~/components/primitives/Fieldset";
import { FormButtons } from "~/components/primitives/FormButtons";
import { FormError } from "~/components/primitives/FormError";
import { Header2 } from "~/components/primitives/Headers";
import { Hint } from "~/components/primitives/Hint";
import { Input } from "~/components/primitives/Input";
import { InputGroup } from "~/components/primitives/InputGroup";
import { Label } from "~/components/primitives/Label";
import { SpinnerWhite } from "~/components/primitives/Spinner";
import { useProject } from "~/hooks/useProject";
import { Form, useActionData, useNavigation } from "~/remix";
import { conformZodMessage, parseWithZod } from "~/utils/conform";

function createSchema(
  constraints: {
    getSlugMatch?: (slug: string) => { isMatch: boolean; projectSlug: string };
  } = {}
) {
  return z.discriminatedUnion("action", [
    z.object({
      action: z.literal("rename"),
      projectName: z.string().min(3, "Project name must have at least 3 characters").max(50),
    }),
    z.object({
      action: z.literal("delete"),
      projectSlug: z.string().superRefine((slug, ctx) => {
        if (constraints.getSlugMatch === undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: conformZodMessage.VALIDATION_UNDEFINED,
          });
        } else {
          const { isMatch, projectSlug } = constraints.getSlugMatch(slug);
          if (isMatch) {
            return;
          }

          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `The slug must match ${projectSlug}`,
          });
        }
      }),
    }),
  ]);
}

type FormAction = "rename" | "delete";

export function submissionFor(lastSubmission: unknown, formAction: FormAction) {
  return lastSubmission &&
    typeof lastSubmission === "object" &&
    "formAction" in lastSubmission &&
    lastSubmission.formAction === formAction
    ? lastSubmission
    : undefined;
}

export default function GeneralSettingsPage() {
  const project = useProject();
  const lastSubmission = useActionData();
  const navigation = useNavigation();

  const [hasRenameFormChanges, setHasRenameFormChanges] = useState(false);

  const [renameForm, { projectName }] = useForm({
    id: "rename-project",
    // TODO: type this
    lastResult: submissionFor(lastSubmission, "rename") as any,
    shouldRevalidate: "onSubmit",
    onValidate({ formData }) {
      return parseWithZod(formData, {
        schema: createSchema(),
      });
    },
  });

  const isRenameLoading =
    navigation.formData?.get("action") === "rename" &&
    (navigation.state === "submitting" || navigation.state === "loading");

  const [deleteForm, { projectSlug }] = useForm({
    id: "delete-project",
    // TODO: type this
    lastResult: submissionFor(lastSubmission, "delete") as any,
    shouldValidate: "onInput",
    shouldRevalidate: "onSubmit",
    onValidate({ formData }) {
      return parseWithZod(formData, {
        schema: createSchema({
          getSlugMatch: (slug) => ({ isMatch: slug === project.slug, projectSlug: project.slug }),
        }),
      });
    },
  });

  const isDeleteLoading =
    navigation.formData?.get("action") === "delete" &&
    (navigation.state === "submitting" || navigation.state === "loading");

  const [deleteInputValue, setDeleteInputValue] = useState("");

  return (
    <MainHorizontallyCenteredContainer className="md:mt-6">
      <div className="flex flex-col gap-6">
        <div>
          <Header2 spacing>General</Header2>
          <div className="w-full rounded-sm border border-grid-dimmed p-4">
            <Fieldset className="mb-5">
              <InputGroup fullWidth>
                <Label>Project ref</Label>
                <ClipboardField value={project.externalRef} variant={"secondary/medium"} />
                <Hint>
                  This goes in your{" "}
                  <InlineCode variant="extra-extra-small">trigger.config</InlineCode> file.
                </Hint>
              </InputGroup>
            </Fieldset>
            <Form method="post" {...getFormProps(renameForm)}>
              <Fieldset>
                <InputGroup fullWidth>
                  <Label htmlFor={projectName.id}>Project name</Label>
                  <Input
                    {...getInputProps(projectName, { type: "text" })}
                    defaultValue={project.name}
                    placeholder="Project name"
                    icon={FolderIcon}
                    autoFocus
                    onChange={(e) => {
                      setHasRenameFormChanges(e.target.value !== project.name);
                    }}
                  />
                  <FormError id={projectName.errorId}>{projectName.errors}</FormError>
                  <FormError>{renameForm.errors}</FormError>
                </InputGroup>
                <FormButtons
                  confirmButton={
                    <Button
                      type="submit"
                      name="action"
                      value="rename"
                      variant={"secondary/small"}
                      disabled={isRenameLoading || !hasRenameFormChanges}
                      LeadingIcon={isRenameLoading ? SpinnerWhite : undefined}
                    >
                      Save
                    </Button>
                  }
                />
              </Fieldset>
            </Form>
          </div>
        </div>

        <div>
          <Header2 spacing>Danger zone</Header2>
          <div className="w-full rounded-sm border border-rose-500/40 p-4">
            <Form method="post" {...getFormProps(deleteForm)}>
              <Fieldset>
                <InputGroup fullWidth>
                  <Label htmlFor={projectSlug.id}>Delete project</Label>
                  <Input
                    {...getInputProps(projectSlug, { type: "text" })}
                    placeholder="Your project slug"
                    icon={ExclamationTriangleIcon}
                    onChange={(e) => setDeleteInputValue(e.target.value)}
                  />
                  <FormError id={projectSlug.errorId}>{projectSlug.errors}</FormError>
                  <FormError>{deleteForm.errors}</FormError>
                  <Hint>
                    This change is irreversible, so please be certain. Type in the Project slug
                    <InlineCode variant="extra-small">{project.slug}</InlineCode> and then press
                    Delete.
                  </Hint>
                </InputGroup>
                <FormButtons
                  confirmButton={
                    <Button
                      type="submit"
                      name="action"
                      value="delete"
                      variant={"danger/small"}
                      LeadingIcon={isDeleteLoading ? SpinnerWhite : TrashIcon}
                      leadingIconClassName="text-white"
                      disabled={isDeleteLoading || deleteInputValue !== project.slug}
                    >
                      Delete
                    </Button>
                  }
                />
              </Fieldset>
            </Form>
          </div>
        </div>
      </div>
    </MainHorizontallyCenteredContainer>
  );
}
