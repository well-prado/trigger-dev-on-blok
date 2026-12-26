// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/primitives/Tabs.tsx.
import { motion } from "framer-motion";
import { useRef, type ReactNode } from "react";
import { headerVariants } from "~/components/primitives/Headers";
import { ShortcutKey } from "~/components/primitives/ShortcutKey";
import { useShortcutKeys, type ShortcutDefinition } from "~/hooks/useShortcutKeys";
import { cn } from "~/utils/cn";

/** `"title"` names the table below it: header2 text, filter-bar height, underline on the border. */
export type Variants = "underline" | "pipe-divider" | "segmented" | "title";

/** Shared with `TitleBar` so the tabbed and tab-less bars match. */
export const TITLE_BAR_CHROME = "flex h-10 shrink-0 gap-x-6 border-b border-grid-bright";

export function TabContainer({
  children,
  className,
  variant = "underline",
}: {
  children: ReactNode;
  className?: string;
  variant?: Variants;
}) {
  if (variant === "segmented") {
    return (
      <div
        className={cn(
          "relative flex h-10 items-center rounded bg-background-raised/50 p-1",
          className
        )}
      >
        {children}
      </div>
    );
  }

  if (variant === "title") {
    return <div className={cn(TITLE_BAR_CHROME, "items-stretch", className)}>{children}</div>;
  }

  if (variant === "underline") {
    return (
      <div className={cn(`flex gap-x-6 border-b border-grid-bright`, className)}>{children}</div>
    );
  }

  return <div className={cn(`flex`, className)}>{children}</div>;
}

export function TabButton({
  isActive,
  layoutId,
  shortcut,
  variant = "underline",
  size = "base",
  className,
  ...props
}: {
  isActive: boolean;
  shortcut?: ShortcutDefinition;
  layoutId: string;
  variant?: Variants;
  /** `"small"` drops the title variant's label to body size. Layout is unchanged. */
  size?: "base" | "small";
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const ref = useRef<HTMLButtonElement>(null);

  useShortcutKeys({
    shortcut,
    action: () => {
      if (ref.current) {
        ref.current.click();
      }
    },
    disabled: props.disabled,
  });

  const title = variant === "title";

  return (
    <button
      className={cn(
        // A <button>, so it needs the pointer set: Tailwind v4 gives buttons the default cursor.
        "group/tab flex cursor-pointer flex-col items-center focus-custom",
        title ? "h-full" : "pt-1",
        className,
        props.disabled && "pointer-events-none opacity-50"
      )}
      type="button"
      ref={ref}
      {...props}
    >
      <div className={cn("flex items-center gap-1", title && "flex-1")}>
        <span
          className={cn(
            "transition duration-200",
            title
              ? cn(
                  size === "small"
                    ? "font-sans text-sm font-normal leading-5"
                    : headerVariants.header2.text,
                  isActive
                    ? "text-text-bright"
                    : "text-text-dimmed group-hover/tab:text-text-bright"
                )
              : "text-sm text-text-bright"
          )}
        >
          {props.children}
        </span>
        {shortcut && <ShortcutKey className={cn("")} shortcut={shortcut} variant={"small"} />}
      </div>
      {isActive ? (
        <motion.div
          layoutId={layoutId}
          transition={{ type: "spring", stiffness: 500, damping: 30 }}
          className={cn("h-0.5 w-full bg-indigo-500", !title && "mt-1")}
        />
      ) : (
        <div
          className={cn(
            "h-0.5 w-full bg-surface-control-active opacity-0 transition duration-200 group-hover/tab:opacity-100",
            !title && "mt-1"
          )}
        />
      )}
    </button>
  );
}
