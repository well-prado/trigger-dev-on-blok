// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/resources.orgs.$organizationSlug.projects.$projectParam.env.$envParam.waitpoints.$waitpointFriendlyId.complete/route.tsx.
import type { WaitpointTokenStatus } from "@trigger.dev/core/v3";
import { useRef } from "react";
import { AnimatedHourglassIcon } from "~/assets/icons/AnimatedHourglassIcon";
import { LazyJSONEditor } from "~/components/code/LazyJSONEditor";
import { Button } from "~/components/primitives/Buttons";
import { DateTime } from "~/components/primitives/DateTime";
import { Paragraph } from "~/components/primitives/Paragraph";
import { SpinnerWhite } from "~/components/primitives/Spinner";
import { InfoIconTooltip } from "~/components/primitives/Tooltip";
import { LiveCountdown } from "~/components/runs/v3/LiveTimer";
import type { Waitpoint } from "~/data.gen";
import { useEnvironment } from "~/hooks/useEnvironment";
import { useOrganization } from "~/hooks/useOrganizations";
import { useProject } from "~/hooks/useProject";
import { Form, useLocation, useNavigation, useSubmit } from "~/remix";

type FormWaitpoint = Pick<Waitpoint, "id" | "type" | "completedAfter"> & {
  status: WaitpointTokenStatus;
};

export function CompleteWaitpointForm({ waitpoint }: { waitpoint: FormWaitpoint }) {
  return (
    <div className="space-y-3">
      {waitpoint.type === "DATETIME" ? (
        waitpoint.completedAfter ? (
          <CompleteDateTimeWaitpointForm
            waitpoint={{
              friendlyId: waitpoint.id,
              completedAfter: waitpoint.completedAfter,
            }}
          />
        ) : (
          <>Waitpoint doesn't have a complete date</>
        )
      ) : (
        <CompleteManualWaitpointForm waitpoint={waitpoint} />
      )}
    </div>
  );
}

function CompleteDateTimeWaitpointForm({
  waitpoint,
}: {
  waitpoint: { friendlyId: string; completedAfter: Date };
}) {
  const location = useLocation();
  const navigation = useNavigation();
  const isLoading = navigation.state !== "idle";
  const organization = useOrganization();
  const project = useProject();
  const environment = useEnvironment();

  // oxlint-disable-next-line react/purity -- This form intentionally snapshots wall-clock time for its deadline UI.
  const now = Date.now();
  const timeToComplete = waitpoint.completedAfter.getTime() - now;
  if (timeToComplete < 0) {
    return (
      <div className="flex items-center justify-center">
        <Paragraph variant="small/bright">Waitpoint completed</Paragraph>
      </div>
    );
  }

  return (
    <Form
      action={`/resources/orgs/${organization.slug}/projects/${project.slug}/env/${environment.slug}/waitpoints/${waitpoint.friendlyId}/complete`}
      method="post"
      className="grid h-full max-h-full grid-rows-[2.5rem_1fr_3.25rem] overflow-hidden border-t border-grid-bright"
    >
      <div className="mx-3 flex items-center">
        <Paragraph variant="small/bright">Manually skip this waitpoint</Paragraph>
      </div>
      <div className="border-t border-grid-dimmed">
        <input type="hidden" name="type" value={"DATETIME"} />
        <input
          type="hidden"
          name="successRedirect"
          value={`${location.pathname}${location.search}`}
        />
        <input
          type="hidden"
          name="failureRedirect"
          value={`${location.pathname}${location.search}`}
        />
        <div className="flex flex-wrap items-center justify-between gap-1 p-2 text-sm tabular-nums">
          <div className="flex items-center gap-1">
            <AnimatedHourglassIcon
              className="text-dimmed-dimmed size-4"
              delay={(waitpoint.completedAfter.getMilliseconds() - now) / 1000}
            />
            <span className="mt-0.5 ">
              <LiveCountdown endTime={waitpoint.completedAfter} />
            </span>
          </div>
          <DateTime date={waitpoint.completedAfter} />
        </div>
      </div>
      <div className="flex items-center justify-end border-t border-grid-dimmed bg-background-dimmed px-2">
        <Button
          variant="secondary/medium"
          type="submit"
          disabled={isLoading}
          LeadingIcon={isLoading ? SpinnerWhite : undefined}
        >
          {isLoading ? "Completing…" : "Skip waitpoint"}
        </Button>
      </div>
    </Form>
  );
}

function CompleteManualWaitpointForm({ waitpoint }: { waitpoint: { id: string } }) {
  const location = useLocation();
  const navigation = useNavigation();
  const submit = useSubmit();
  const isLoading = navigation.state !== "idle";
  const organization = useOrganization();
  const project = useProject();
  const environment = useEnvironment();

  const currentJson = useRef<string>("{\n\n}");
  const formAction = `/resources/orgs/${organization.slug}/projects/${project.slug}/env/${environment.slug}/waitpoints/${waitpoint.id}/complete`;

  const submitForm = (e: React.FormEvent<HTMLFormElement>) => {
    const formData = new FormData(e.currentTarget);
    const data: Record<string, string> = {
      type: formData.get("type") as string,
      failureRedirect: formData.get("failureRedirect") as string,
      successRedirect: formData.get("successRedirect") as string,
    };

    data.payload = currentJson.current;

    submit(data, {
      action: formAction,
      method: "post",
    });
    e.preventDefault();
  };

  return (
    <Form
      action={formAction}
      method="post"
      onSubmit={(e) => submitForm(e)}
      className="grid h-full max-h-full grid-rows-[2.5rem_1fr_3.25rem] overflow-hidden border-t border-grid-bright"
    >
      <input type="hidden" name="type" value={"MANUAL"} />
      <input
        type="hidden"
        name="successRedirect"
        value={`${location.pathname}${location.search}`}
      />
      <input
        type="hidden"
        name="failureRedirect"
        value={`${location.pathname}${location.search}`}
      />
      <div className="mx-3 flex items-center gap-1">
        <Paragraph variant="small/bright">Manually complete this waitpoint</Paragraph>
        <InfoIconTooltip
          content={
            "This is will immediately complete this waitpoint with the payload you specify. This is useful during development for testing."
          }
          contentClassName="normal-case tracking-normal max-w-xs"
        />
      </div>
      <div className="overflow-y-auto bg-background-deep scrollbar-thin scrollbar-track-transparent scrollbar-thumb-surface-control">
        <div className="max-h-[70vh] min-h-40 overflow-y-auto bg-background-deep scrollbar-thin scrollbar-track-transparent scrollbar-thumb-surface-control">
          <LazyJSONEditor
            autoFocus
            // oxlint-disable-next-line react/refs -- This ref intentionally coordinates an imperative route integration outside React state.
            defaultValue={currentJson.current}
            readOnly={false}
            basicSetup
            onChange={(v) => {
              currentJson.current = v;
            }}
            showClearButton={false}
            showCopyButton={false}
            height="100%"
            min-height="100%"
            max-height="100%"
          />
        </div>
      </div>
      <div className="flex items-center justify-end gap-2 border-t border-grid-dimmed bg-background-dimmed px-2">
        <Button
          variant="secondary/medium"
          type="submit"
          disabled={isLoading}
          LeadingIcon={isLoading ? SpinnerWhite : undefined}
        >
          {isLoading ? "Completing…" : "Complete waitpoint"}
        </Button>
      </div>
    </Form>
  );
}

export function ForceTimeout({ waitpoint }: { waitpoint: { id: string } }) {
  const location = useLocation();
  const navigation = useNavigation();
  const isLoading = navigation.state !== "idle";
  const organization = useOrganization();
  const project = useProject();
  const environment = useEnvironment();

  const formAction = `/resources/orgs/${organization.slug}/projects/${project.slug}/env/${environment.slug}/waitpoints/${waitpoint.id}/complete`;

  return (
    <Form action={formAction} method="post">
      <input type="hidden" name="type" value={"MANUAL"} />
      <input type="hidden" name="isTimeout" value={"1"} />
      <input
        type="hidden"
        name="successRedirect"
        value={`${location.pathname}${location.search}`}
      />
      <input
        type="hidden"
        name="failureRedirect"
        value={`${location.pathname}${location.search}`}
      />
      <Button
        variant="tertiary/small"
        type="submit"
        disabled={isLoading}
        LeadingIcon={isLoading ? SpinnerWhite : undefined}
      >
        {isLoading ? "Forcing timeout…" : "Force timeout"}
      </Button>
    </Form>
  );
}
