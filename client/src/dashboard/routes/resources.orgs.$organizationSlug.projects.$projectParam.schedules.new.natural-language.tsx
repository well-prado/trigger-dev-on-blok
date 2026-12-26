// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/resources.orgs.$organizationSlug.projects.$projectParam.schedules.new.natural-language.tsx.
import { useEffect, useRef, useState } from "react";
import { AISparkleIcon } from "~/assets/icons/AISparkleIcon";
import { Button } from "~/components/primitives/Buttons";
import { FormError } from "~/components/primitives/FormError";
import { Label } from "~/components/primitives/Label";
import { Spinner } from "~/components/primitives/Spinner";
import type { RouteData } from "~/data.gen";
import { useOrganization } from "~/hooks/useOrganizations";
import { useProject } from "~/hooks/useProject";
import { useFetcher, type ShouldRevalidateFunction } from "~/remix";

// Generating a cron changes no data; revalidating remounts the side sheet form and drops it.
export const skipRevalidationAfterCronGeneration: ShouldRevalidateFunction = ({
  formAction,
  defaultShouldRevalidate,
}) => (formAction?.endsWith("/schedules/new/natural-language") ? false : defaultShouldRevalidate);

type AIGeneratedCronFieldProps = {
  onSuccess: (cron: string) => void;
};

export function AIGeneratedCronField({ onSuccess }: AIGeneratedCronFieldProps) {
  const fetcher = useFetcher<RouteData["resourcesOrgsOrganizationSlugProjectsProjectParamSchedulesNewNaturalLanguageAction"]>("resourcesOrgsOrganizationSlugProjectsProjectParamSchedulesNewNaturalLanguageAction");
  const [text, setText] = useState<string>("");
  const onSuccessRef = useRef(onSuccess);
  // oxlint-disable-next-line react/refs -- This ref intentionally coordinates an imperative route integration outside React state.
  onSuccessRef.current = onSuccess;
  const organization = useOrganization();
  const project = useProject();
  const isLoading = fetcher.state !== "idle";

  const resultData = fetcher.data;

  useEffect(() => {
    if (resultData?.cron !== undefined) {
      onSuccessRef.current(resultData.cron);
    }
  }, [resultData?.cron]);

  const submit = (value: string) => {
    fetcher.submit(
      { message: value },
      {
        method: "POST",
        action: `/resources/orgs/${organization.slug}/projects/${project.slug}/schedules/new/natural-language`,
        encType: "application/json",
      }
    );
  };

  return (
    <div className="max-w-md">
      <Label>
        <AISparkleIcon className="inline-block size-4" /> Describe your schedule using natural
        language
      </Label>
      <div
        className="mt-1 rounded p-px"
        style={{ background: "linear-gradient(to bottom right, #E543FF, #286399)" }}
      >
        <div className="overflow-hidden rounded-sm bg-background-bright">
          <textarea
            value={text}
            placeholder="e.g. the last Friday of the month at 6am"
            onChange={(e) => setText(e.target.value)}
            rows={3}
            className="m-0 min-h-10 w-full border-0 bg-background-bright px-3 py-2 text-sm text-text-bright scrollbar-thin scrollbar-track-transparent scrollbar-thumb-surface-control file:border-0 file:bg-transparent file:text-base file:font-medium focus:border-0 focus:outline-hidden focus:ring-0 focus-visible:outline-hidden focus-visible:ring-0 focus-visible:ring-offset-0 disabled:cursor-not-allowed disabled:opacity-50"
          />
          <div className="flex justify-end gap-2 px-2 pb-2">
            <Button
              type="button"
              variant="tertiary/small"
              disabled={isLoading}
              LeadingIcon={isLoading ? Spinner : AISparkleIcon}
              onClick={() => submit(text)}
              className="pl-1.5"
              iconSpacing="gap-1.5"
            >
              {isLoading ? "Generating" : "Generate"}
            </Button>
          </div>
        </div>
      </div>
      {resultData?.isValid === false ? (
        <FormError className="mt-2">{resultData.error}</FormError>
      ) : null}
    </div>
  );
}
