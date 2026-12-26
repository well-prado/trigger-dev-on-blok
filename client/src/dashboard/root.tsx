import type { ReactNode } from "react";
import { useEffect } from "react";
import "non.geist";
import "non.geist/mono";
import "~/tailwind.css";
import { TimezoneSetter } from "~/components/TimezoneSetter";
import { LocaleContextProvider } from "~/components/primitives/LocaleProvider";
import { OperatingSystemContextProvider } from "~/components/primitives/OperatingSystemProvider";
import { ShortcutsProvider } from "~/components/primitives/ShortcutsProvider";
import { Toast } from "~/components/primitives/Toast";
import { applyThemeContrast, useSystemThemeSync } from "~/hooks/useSystemThemeSync";
import type { RouteData } from "~/data.gen";
import { useTypedLoaderData } from "~/remix";

/** What is around every page: its theme, its shortcuts and the messages of what was just done. */
export function AppRoot({ children }: { children: ReactNode }) {
  const root = useTypedLoaderData<RouteData["root"] | undefined>("root");
  useSystemThemeSync(root?.themePreference ?? "dark", root?.systemThemes);
  useEffect(() => {
    applyThemeContrast(root?.themeContrast ?? 0);
    const { dataset } = document.documentElement;
    dataset.iconContrast = String(root?.iconContrast ?? false);
    dataset.underlineLinks = String(root?.underlineLinks ?? false);
  }, [root?.themeContrast, root?.iconContrast, root?.underlineLinks]);
  return (
    <OperatingSystemContextProvider platform={navigator.userAgent.includes("Mac") ? "mac" : "windows"}>
      <LocaleContextProvider locales={navigator.languages as string[]}>
        <ShortcutsProvider>
          {root?.user && <TimezoneSetter />}
          {children}
          <Toast />
        </ShortcutsProvider>
      </LocaleContextProvider>
    </OperatingSystemContextProvider>
  );
}
