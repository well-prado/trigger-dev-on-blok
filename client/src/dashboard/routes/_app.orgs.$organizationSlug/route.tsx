// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug/route.tsx.
import { z } from "zod";
import type { RouteData } from "~/data.gen";
import { useTypedMatchesData } from "~/hooks/useTypedMatchData";
import { Outlet, type ShouldRevalidateFunction, type UIMatch } from "~/remix";
import { isEnvironmentPauseResumeFormSubmission } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.concurrency/environmentPauseResume";
import { isBillingLimitSettingsFormSubmission } from "~/routes/_app.orgs.$organizationSlug.settings.billing-limits/billingLimitsRevalidation";

const ParamsSchema = z.object({
  organizationSlug: z.string(),
  projectParam: z.string().optional(),
  envParam: z.string().optional(),
});

export function useCurrentPlan(matches?: UIMatch[]) {
  const data = useTypedMatchesData<RouteData["organization"]>({
    id: "routes/_app.orgs.$organizationSlug",
    matches,
  });

  return data?.currentPlan;
}

/** Whether the optional RBAC plugin is installed (gates the Roles UI). */
export function useIsUsingRbacPlugin(matches?: UIMatch[]) {
  const data = useTypedMatchesData<RouteData["organization"]>({
    id: "routes/_app.orgs.$organizationSlug",
    matches,
  });

  return data?.isUsingRbacPlugin ?? false;
}

/** Whether the optional coupons plugin is installed (gates promo code fields, links and pages). */
export function useIsUsingCouponsPlugin(matches?: UIMatch[]) {
  const data = useTypedMatchesData<RouteData["organization"]>({
    id: "routes/_app.orgs.$organizationSlug",
    matches,
  });

  return data?.isUsingCouponsPlugin ?? false;
}

/** Whether the audit log plugin is installed (gates links to the audit log). */
export function useIsUsingAuditLogPlugin(matches?: UIMatch[]) {
  const data = useTypedMatchesData<RouteData["organization"]>({
    id: "routes/_app.orgs.$organizationSlug",
    matches,
  });

  return data?.isUsingAuditLogPlugin ?? false;
}

/** Whether the optional SSO plugin is installed (gates the SSO UI). */
export function useIsUsingSsoPlugin(matches?: UIMatch[]) {
  const data = useTypedMatchesData<RouteData["organization"]>({
    id: "routes/_app.orgs.$organizationSlug",
    matches,
  });

  return data?.isUsingSsoPlugin ?? false;
}

export const shouldRevalidate: ShouldRevalidateFunction = (params) => {
  const { currentParams, nextParams } = params;

  const current = ParamsSchema.safeParse(currentParams);
  const next = ParamsSchema.safeParse(nextParams);

  if (current.success && next.success) {
    if (current.data.organizationSlug !== next.data.organizationSlug) {
      return true;
    }
    if (current.data.projectParam !== next.data.projectParam) {
      return true;
    }
    if (current.data.envParam !== next.data.envParam) {
      return true;
    }
  }

  // Invalidate if the environment has been paused or resumed
  if (isEnvironmentPauseResumeFormSubmission(params.formMethod, params.formData)) {
    return true;
  }

  if (isBillingLimitSettingsFormSubmission(params.formMethod, params.formData)) {
    return true;
  }

  // A refused dashboard create means the dashboard count on the page is stale
  if (params.formMethod === "POST" && params.formAction?.endsWith("/dashboards/create")) {
    return true;
  }

  // This prevents revalidation when there are search params changes
  // IMPORTANT: If the loader function depends on search params, this should be updated
  return params.currentUrl.pathname !== params.nextUrl.pathname;
};

export default function Organization() {
  return <Outlet />;
}
