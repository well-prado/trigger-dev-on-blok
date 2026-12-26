// The layout is that of Trigger.dev 4.9.10 (Apache-2.0, see NOTICE: apps/webapp/app/components/LoginPageLayout.tsx). What it says is ours.
import { LogoType } from "~/components/LogoType";
import { Header3 } from "~/components/primitives/Headers";
import { Paragraph } from "~/components/primitives/Paragraph";
import { cn } from "~/utils/cn";

export function LoginPageLayout({
  children,
  rightContent,
  scrollable,
  singleColumn,
}: {
  children: React.ReactNode;
  /** Replaces the default panel on the right (e.g. a promo highlight). */
  rightContent?: React.ReactNode;
  /** Scrolls only the content between the logo and footer when it is taller than the viewport. */
  scrollable?: boolean;
  /** Drops the right-hand panel so the content column spans the full width. */
  singleColumn?: boolean;
}) {
  const footer = (
    <Paragraph variant="small" className="text-center">
      No e-mail came, or no way in? Ask whoever runs this server.
    </Paragraph>
  );

  return (
    <main className={cn("grid h-full grid-cols-1", !singleColumn && "lg:grid-cols-2")}>
      <div
        className={cn(
          "bg-background-dimmed lg:bg-background-bright",
          !singleColumn && "lg:border-r lg:border-grid-bright",
          scrollable && "h-full min-h-0 overflow-hidden"
        )}
      >
        <div
          className={cn(
            "flex h-full flex-col items-center justify-center p-6 lg:justify-between",
            scrollable && "pb-0"
          )}
        >
          <div className="hidden w-full items-center justify-between lg:flex">
            <a href="/">
              <LogoType className="w-36" />
            </a>
          </div>
          {scrollable ? (
            <div className="min-h-0 w-full flex-1 overflow-y-auto">
              <div className="flex min-h-full w-full flex-col items-center">
                <div
                  className={cn(
                    "flex w-full flex-1 items-center justify-center",
                    singleColumn ? "max-w-2xl" : "max-w-xs"
                  )}
                >
                  <div className="w-full">{children}</div>
                </div>
                <div className="pb-6 pt-4">{footer}</div>
              </div>
            </div>
          ) : (
            <div className="flex h-full w-full max-w-xs items-center justify-center">
              <div className="w-full">{children}</div>
            </div>
          )}
          {!scrollable && footer}
        </div>
      </div>
      {!singleColumn && (
        <div className="hidden p-6 lg:grid">
          {rightContent ?? (
            <div className="flex h-full flex-col items-center justify-center px-16">
              <Header3 className="text-center text-2xl font-normal leading-8 text-text-dimmed lg-height:text-xl md-height:text-lg">
                Background tasks in TypeScript, on a server of your own.
              </Header3>
              <Paragraph className="mt-4 text-center text-text-dimmed/60">
                Made with BLOK. Works with the SDK and the CLI of Trigger.dev as they are.
              </Paragraph>
            </div>
          )}
        </div>
      )}
    </main>
  );
}
