// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app/route.tsx.
import { AppContainer } from "~/components/layout/AppLayout";
import { Outlet, type ShouldRevalidateFunction } from "~/remix";
import { onlyDetailTabChanged } from "~/utils/detailTabRevalidation";

// A detail page tab switch: this loader doesn't read `?tab=`.
export const shouldRevalidate: ShouldRevalidateFunction = (args) =>
  onlyDetailTabChanged(args) ? false : args.defaultShouldRevalidate;

export default function App() {
  return (
    <AppContainer>
      <Outlet />
    </AppContainer>
  );
}
