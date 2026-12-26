// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.settings.integrations/route.tsx.
import { getFormProps, getInputProps, useForm } from "@conform-to/react";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { InlineCode } from "~/components/code/InlineCode";
import { IntegrationsCardRequired } from "~/components/integrations/IntegrationsCardRequired";
import { Button } from "~/components/primitives/Buttons";
import { FormError } from "~/components/primitives/FormError";
import { Input } from "~/components/primitives/Input";
import { SettingsActions, SettingsContainer, SettingsHeader, SettingsRow, SettingsSection } from "~/components/primitives/SettingsLayout";
import { SpinnerWhite } from "~/components/primitives/Spinner";
import type { RouteData } from "~/data.gen";
import { useEnvironment } from "~/hooks/useEnvironment";
import { useOrganization } from "~/hooks/useOrganizations";
import { useProject } from "~/hooks/useProject";
import { Form, useActionData, useNavigation, useSearchParams, useTypedFetcher, useTypedLoaderData } from "~/remix";
import { GitHubSettingsPanel } from "~/routes/resources.orgs.$organizationSlug.projects.$projectParam.env.$envParam.github";
import { VercelOnboardingModal, VercelSettingsPanel } from "~/routes/resources.orgs.$organizationSlug.projects.$projectParam.env.$envParam.vercel";
import { parseWithZod } from "~/utils/conform";
import { pageMeta } from "~/utils/pageTitle";
import { v3BillingPath, vercelResourcePath } from "~/utils/pathBuilder";
import type { BuildSettings } from "~/v3/buildSettings";

export const meta = pageMeta("Integrations");

const UpdateBuildSettingsFormSchema = z.object({
  action: z.literal("update-build-settings"),
  triggerConfigFilePath: z
    .string()
    .trim()
    .optional()
    .transform((val) => (val ? val.replace(/^\/+/, "") : val))
    .refine((val) => !val || val.length <= 255, {
      message: "Config file path must not exceed 255 characters",
    }),
  installCommand: z
    .string()
    .trim()
    .optional()
    .refine((val) => !val || !val.includes("\n"), {
      message: "Install command must be a single line",
    })
    .refine((val) => !val || val.length <= 500, {
      message: "Install command must not exceed 500 characters",
    }),
  preBuildCommand: z
    .string()
    .trim()
    .optional()
    .refine((val) => !val || !val.includes("\n"), {
      message: "Pre-build command must be a single line",
    })
    .refine((val) => !val || val.length <= 500, {
      message: "Pre-build command must not exceed 500 characters",
    }),
});

export default function IntegrationsSettingsPage() {
  const {
    githubAppConfigured,
    githubAppEnabled,
    buildSettings,
    vercelIntegrationEnabled,
    canManageBuildSettings,
    integrationsNeedCard,
  } = useTypedLoaderData<RouteData["settingsIntegrations"]>("settingsIntegrations");
  const project = useProject();
  const organization = useOrganization();
  const environment = useEnvironment();
  const [searchParams, setSearchParams] = useSearchParams();

  // Vercel onboarding modal state
  const hasQueryParam = searchParams.get("vercelOnboarding") === "true";
  const nextUrl = searchParams.get("next");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const vercelFetcher = useTypedFetcher<RouteData["resourcesOrgsOrganizationSlugProjectsProjectParamEnvEnvParamVercel"]>("resourcesOrgsOrganizationSlugProjectsProjectParamEnvEnvParamVercel");
  const loadVercelOnboarding = vercelFetcher.load;
  const onboardingData = vercelFetcher.data?.onboardingData ?? null;
  const hasVercelFetcherData = vercelFetcher.data !== undefined;
  const onboardingDataUnavailable =
    hasVercelFetcherData && vercelFetcher.state === "idle" && onboardingData === null;
  const vercelOnboardingPath = `${vercelResourcePath(
    organization.slug,
    project.slug,
    environment.slug
  )}?vercelOnboarding=true`;

  // Helper to open modal and ensure query param is present
  const openVercelOnboarding = useCallback(() => {
    setIsModalOpen(true);
    // Ensure query param is present to maintain state during form submissions
    if (!hasQueryParam) {
      setSearchParams((prev) => {
        prev.set("vercelOnboarding", "true");
        return prev;
      });
    }
  }, [hasQueryParam, setSearchParams]);

  const closeVercelOnboarding = useCallback(() => {
    // Remove query param if present
    if (hasQueryParam) {
      setSearchParams((prev) => {
        prev.delete("vercelOnboarding");
        return prev;
      });
    }
    // Close modal
    setIsModalOpen(false);
  }, [hasQueryParam, setSearchParams]);

  // When query param is present, handle modal opening
  // Note: We don't close the modal based on data state during onboarding - only when explicitly closed
  useEffect(() => {
    if (hasQueryParam && vercelIntegrationEnabled) {
      // Ensure query param is present and modal is open
      if (onboardingData && vercelFetcher.state === "idle") {
        // Data is loaded, ensure modal is open (query param takes precedence)
        if (!isModalOpen) {
          // oxlint-disable-next-line react/set-state-in-effect -- This effect intentionally synchronizes route state after an external or lifecycle change.
          openVercelOnboarding();
        }
      } else if (vercelFetcher.state === "idle" && !hasVercelFetcherData) {
        // Load onboarding data
        loadVercelOnboarding(vercelOnboardingPath);
      }
    } else if (!hasQueryParam && isModalOpen) {
      // Query param removed but modal is open, close modal
      setIsModalOpen(false);
    }
  }, [
    hasQueryParam,
    vercelIntegrationEnabled,
    onboardingData,
    hasVercelFetcherData,
    vercelFetcher.state,
    isModalOpen,
    openVercelOnboarding,
    loadVercelOnboarding,
    vercelOnboardingPath,
  ]);

  // Ensure modal stays open when query param is present (even after data reloads)
  // This is a safeguard to prevent the modal from closing during form submissions
  useEffect(() => {
    if (hasQueryParam && !isModalOpen) {
      // Query param is present but modal is closed, open it
      // This ensures the modal stays open during the onboarding flow
      // oxlint-disable-next-line react/set-state-in-effect -- This effect intentionally synchronizes route state after an external or lifecycle change.
      openVercelOnboarding();
    }
  }, [hasQueryParam, isModalOpen, openVercelOnboarding]);

  // When data finishes loading (from query param), ensure modal is open
  useEffect(() => {
    if (hasQueryParam && onboardingData && vercelFetcher.state === "idle") {
      // Data loaded and query param is present, ensure modal is open
      if (!isModalOpen) {
        // oxlint-disable-next-line react/set-state-in-effect -- This effect intentionally synchronizes route state after an external or lifecycle change.
        openVercelOnboarding();
      }
    }
  }, [hasQueryParam, onboardingData, vercelFetcher.state, isModalOpen, openVercelOnboarding]);

  // Track if we're waiting for data from button click (not query param)
  const waitingForButtonClickRef = useRef(false);

  // Handle opening modal from button click (without query param)
  const handleOpenVercelModal = useCallback(() => {
    // Add query param to maintain state during form submissions
    if (!hasQueryParam) {
      setSearchParams((prev) => {
        prev.set("vercelOnboarding", "true");
        return prev;
      });
    }

    if (onboardingData) {
      // Data already loaded, open modal immediately
      openVercelOnboarding();
    } else {
      // Need to load data first, mark that we're waiting for button click
      waitingForButtonClickRef.current = true;
      loadVercelOnboarding(vercelOnboardingPath);
    }
  }, [
    loadVercelOnboarding,
    vercelOnboardingPath,
    onboardingData,
    setSearchParams,
    hasQueryParam,
    openVercelOnboarding,
  ]);

  // When data loads from button click, open modal
  useEffect(() => {
    if (waitingForButtonClickRef.current && onboardingData && vercelFetcher.state === "idle") {
      // Data loaded from button click, open modal and ensure query param is present
      waitingForButtonClickRef.current = false;
      openVercelOnboarding();
    }
  }, [onboardingData, vercelFetcher.state, openVercelOnboarding]);

  return (
    <>
      <SettingsContainer className="md:mt-6">
        {integrationsNeedCard && (
          <SettingsSection>
            <IntegrationsCardRequired organization={organization} />
          </SettingsSection>
        )}

        {githubAppEnabled && (
          <SettingsSection>
            <SettingsHeader title="Git settings" />
            <GitHubSettingsPanel
              organizationSlug={organization.slug}
              projectSlug={project.slug}
              environmentSlug={environment.slug}
              billingPath={v3BillingPath({ slug: organization.slug })}
              layout="settings"
            />
          </SettingsSection>
        )}

        {githubAppConfigured && vercelIntegrationEnabled && (
          <SettingsSection>
            <SettingsHeader title="Vercel integration" />
            <VercelSettingsPanel
              organizationSlug={organization.slug}
              projectSlug={project.slug}
              environmentSlug={environment.slug}
              onOpenVercelModal={handleOpenVercelModal}
              isLoadingVercelData={
                vercelFetcher.state === "loading" || vercelFetcher.state === "submitting"
              }
            />
          </SettingsSection>
        )}

        <SettingsSection>
          <SettingsHeader
            title="Build settings"
            description={
              <>
                Applies to deployments triggered from GitHub, and CLI deployments run with the{" "}
                <InlineCode variant="extra-small" className="whitespace-nowrap">
                  --native-build
                </InlineCode>{" "}
                flag.
              </>
            }
          />
          <BuildSettingsForm
            buildSettings={buildSettings ?? {}}
            canManageBuildSettings={canManageBuildSettings}
          />
        </SettingsSection>
      </SettingsContainer>

      {/* Vercel Onboarding Modal */}
      {vercelIntegrationEnabled && (
        <VercelOnboardingModal
          isOpen={isModalOpen}
          onClose={closeVercelOnboarding}
          onboardingData={onboardingData}
          organizationSlug={organization.slug}
          projectSlug={project.slug}
          environmentSlug={environment.slug}
          hasStagingEnvironment={vercelFetcher.data?.hasStagingEnvironment ?? false}
          hasPreviewEnvironment={vercelFetcher.data?.hasPreviewEnvironment ?? false}
          hasOrgIntegration={vercelFetcher.data?.hasOrgIntegration ?? false}
          onboardingDataUnavailable={onboardingDataUnavailable}
          nextUrl={nextUrl ?? undefined}
          vercelManageAccessUrl={vercelFetcher.data?.vercelManageAccessUrl}
          onDataReload={(vercelEnvironmentId) => {
            loadVercelOnboarding(
              `${vercelOnboardingPath}${
                vercelEnvironmentId
                  ? `&vercelEnvironmentId=${encodeURIComponent(vercelEnvironmentId)}`
                  : ""
              }`
            );
          }}
        />
      )}
    </>
  );
}

function BuildSettingsForm({
  buildSettings,
  canManageBuildSettings = true,
}: {
  buildSettings: BuildSettings;
  canManageBuildSettings?: boolean;
}) {
  const lastSubmission = useActionData() as any;
  const navigation = useNavigation();

  const [hasBuildSettingsChanges, setHasBuildSettingsChanges] = useState(false);

  const [buildSettingsValues, setBuildSettingsValues] = useState({
    preBuildCommand: buildSettings?.preBuildCommand || "",
    installCommand: buildSettings?.installCommand || "",
    triggerConfigFilePath: buildSettings?.triggerConfigFilePath || "",
  });

  useEffect(() => {
    const hasChanges =
      buildSettingsValues.preBuildCommand !== (buildSettings?.preBuildCommand || "") ||
      buildSettingsValues.installCommand !== (buildSettings?.installCommand || "") ||
      buildSettingsValues.triggerConfigFilePath !== (buildSettings?.triggerConfigFilePath || "");
    // oxlint-disable-next-line react/set-state-in-effect -- This effect intentionally synchronizes route state after an external or lifecycle change.
    setHasBuildSettingsChanges(hasChanges);
  }, [buildSettingsValues, buildSettings]);

  const [buildSettingsForm, fields] = useForm({
    id: "update-build-settings",
    lastResult: lastSubmission,
    shouldRevalidate: "onSubmit",
    onValidate({ formData }) {
      return parseWithZod(formData, {
        schema: UpdateBuildSettingsFormSchema,
      });
    },
  });

  const isBuildSettingsLoading =
    navigation.formData?.get("action") === "update-build-settings" &&
    (navigation.state === "submitting" || navigation.state === "loading");

  return (
    <Form method="post" {...getFormProps(buildSettingsForm)}>
      <SettingsRow
        align="start"
        htmlFor={fields.triggerConfigFilePath.id}
        title="Trigger config file"
        description="Path relative to your repo root. Auto-detected by default."
        action={
          <SettingsControl>
            <Input
              {...getInputProps(fields.triggerConfigFilePath, { type: "text" })}
              variant="medium"
              defaultValue={buildSettings?.triggerConfigFilePath || ""}
              placeholder="trigger.config.ts"
              onChange={(e) => {
                setBuildSettingsValues((prev) => ({
                  ...prev,
                  triggerConfigFilePath: e.target.value,
                }));
              }}
            />
            <FormError id={fields.triggerConfigFilePath.errorId}>
              {fields.triggerConfigFilePath.errors}
            </FormError>
          </SettingsControl>
        }
      />

      <SettingsRow
        align="start"
        htmlFor={fields.installCommand.id}
        title="Install command"
        description="Runs from your repo root. Auto-detected by default."
        action={
          <SettingsControl>
            <Input
              {...getInputProps(fields.installCommand, { type: "text" })}
              variant="medium"
              defaultValue={buildSettings?.installCommand || ""}
              placeholder="e.g., pnpm install"
              onChange={(e) => {
                setBuildSettingsValues((prev) => ({
                  ...prev,
                  installCommand: e.target.value,
                }));
              }}
            />
            <FormError id={fields.installCommand.errorId}>
              {fields.installCommand.errors?.join(", ")}
            </FormError>
          </SettingsControl>
        }
      />
      <SettingsRow
        align="start"
        htmlFor={fields.preBuildCommand.id}
        title="Pre-build command"
        description="Runs from your repo root, before the build."
        action={
          <SettingsControl>
            <Input
              {...getInputProps(fields.preBuildCommand, { type: "text" })}
              variant="medium"
              defaultValue={buildSettings?.preBuildCommand || ""}
              placeholder="e.g., npm run prisma:generate"
              onChange={(e) => {
                setBuildSettingsValues((prev) => ({
                  ...prev,
                  preBuildCommand: e.target.value,
                }));
              }}
            />
            <FormError id={fields.preBuildCommand.errorId}>
              {fields.preBuildCommand.errors?.join(", ")}
            </FormError>
          </SettingsControl>
        }
      />

      <FormError>{buildSettingsForm.errors}</FormError>

      <SettingsActions>
        <Button
          type="submit"
          name="action"
          value="update-build-settings"
          variant="secondary/small"
          disabled={isBuildSettingsLoading || !hasBuildSettingsChanges || !canManageBuildSettings}
          tooltip={
            canManageBuildSettings
              ? undefined
              : "You don't have permission to manage build settings"
          }
          LeadingIcon={isBuildSettingsLoading ? SpinnerWhite : undefined}
        >
          Save
        </Button>
      </SettingsActions>
    </Form>
  );
}

function SettingsControl({ children }: { children: React.ReactNode }) {
  return <div className="flex w-64 flex-col gap-1">{children}</div>;
}
