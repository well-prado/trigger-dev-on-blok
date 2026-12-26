// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.errors/route.tsx.
import { useCallback } from "react";
import { ConfigureErrorAlerts } from "~/components/errors/ConfigureErrorAlerts";
import { PageContainer } from "~/components/layout/AppLayout";
import { Callout } from "~/components/primitives/Callout";
import { Sheet, SheetContent } from "~/components/primitives/SheetV3";
import type { RouteData } from "~/data.gen";
import { useOptimisticLocation } from "~/hooks/useOptimisticLocation";
import { useSearchParams } from "~/hooks/useSearchParam";
import { Outlet, useNavigate, useTypedLoaderData } from "~/remix";

export default function Page() {
  const { alertData, connectToSlackHref, errorsPath } = useTypedLoaderData<RouteData["errors"]>("errors");
  const { has } = useSearchParams();
  const showAlerts = has("alerts") ?? false;
  const navigate = useNavigate();
  const location = useOptimisticLocation();

  const closeAlerts = useCallback(() => {
    const params = new URLSearchParams(location.search);
    params.delete("alerts");
    const qs = params.toString();
    navigate(qs ? `?${qs}` : location.pathname, { replace: true });
  }, [location.search, location.pathname, navigate]);

  return (
    <PageContainer>
      <Outlet />

      <Sheet open={showAlerts} onOpenChange={(open) => !open && closeAlerts()}>
        <SheetContent
          side="right"
          className="w-[420px] min-w-[320px] max-w-[560px] p-0 sm:max-w-[560px]"
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          {alertData ? (
            <ConfigureErrorAlerts
              {...alertData}
              connectToSlackHref={connectToSlackHref}
              formAction={errorsPath}
            />
          ) : (
            <div className="p-3">
              <Callout variant="warning">You don't have permission to view error alerts.</Callout>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </PageContainer>
  );
}
