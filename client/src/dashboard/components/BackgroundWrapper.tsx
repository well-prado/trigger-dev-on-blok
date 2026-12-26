// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/BackgroundWrapper.tsx.
import type { ReactNode } from "react";
import blurredDashboardBackgroundMenuBottomLight from "~/assets/images/blurred-dashboard-background-menu-bottom-light.jpg";
import blurredDashboardBackgroundMenuBottom from "~/assets/images/blurred-dashboard-background-menu-bottom.jpg";
import blurredDashboardBackgroundMenuTopLight from "~/assets/images/blurred-dashboard-background-menu-top-light.jpg";
import blurredDashboardBackgroundMenuTop from "~/assets/images/blurred-dashboard-background-menu-top.jpg";
import blurredDashboardBackgroundTableLight from "~/assets/images/blurred-dashboard-background-table-light.jpg";
import blurredDashboardBackgroundTable from "~/assets/images/blurred-dashboard-background-table.jpg";

/* Blurred dashboard screenshots; the -light set is the same artwork with the
   lightness inverted for the light theme. */
const BACKDROPS = [
  {
    images: {
      menuTop: blurredDashboardBackgroundMenuTop,
      menuBottom: blurredDashboardBackgroundMenuBottom,
      table: blurredDashboardBackgroundTable,
    },
    menuFill: "#121317",
    tableFill: "#101214",
    /* `light` is a zero-specificity variant, so `light:lg:hidden` ties with
       `lg:block` - the `!` guarantees the dark backdrop loses on Light. */
    className: "hidden lg:block light:lg:hidden!",
  },
  {
    images: {
      menuTop: blurredDashboardBackgroundMenuTopLight,
      menuBottom: blurredDashboardBackgroundMenuBottomLight,
      table: blurredDashboardBackgroundTableLight,
    },
    menuFill: "#e9e9ea",
    tableFill: "#ececec",
    className: "hidden light:lg:block",
  },
];

export function BackgroundWrapper({ children }: { children: ReactNode }) {
  return (
    <div className="relative h-full w-full overflow-hidden bg-background-dimmed lg:bg-transparent">
      {BACKDROPS.map(({ images, menuFill, tableFill, className }) => (
        <div key={tableFill} className={className}>
          <div
            className="absolute left-0 top-0 w-[260px] bg-contain bg-top-left bg-no-repeat"
            style={{
              backgroundImage: `url(${images.menuTop})`,
              aspectRatio: "auto",
              height: "100vh",
              backgroundSize: "260px auto",
              backgroundColor: menuFill,
            }}
          />

          <div
            className="absolute bottom-0 left-0 w-[260px] bg-contain bg-bottom-left bg-no-repeat"
            style={{
              backgroundImage: `url(${images.menuBottom})`,
              aspectRatio: "auto",
              height: "100vh",
              backgroundSize: "260px auto",
            }}
          />

          <div
            className="absolute top-0 bg-top-left bg-no-repeat"
            style={{
              left: "260px",
              backgroundImage: `url(${images.table})`,
              width: "100%",
              height: "100vh",
              backgroundSize: "1200px auto",
              backgroundColor: tableFill,
            }}
          />
        </div>
      ))}

      {/* The wrapper clips the backdrop, so content taller than the viewport scrolls here. */}
      <div className="relative z-10 h-full w-full overflow-y-auto scrollbar-thin scrollbar-track-transparent scrollbar-thumb-surface-control">
        {children}
      </div>
    </div>
  );
}
