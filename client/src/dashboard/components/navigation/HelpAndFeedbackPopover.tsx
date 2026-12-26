// From Trigger.dev 4.9.10 (Apache-2.0, see NOTICE), changed: only the documentation and the shortcuts, since the rest is about its cloud.
import { ArrowUpRightIcon } from "@heroicons/react/20/solid";
import { motion } from "framer-motion";
import { useRef, useState } from "react";
import { BookIcon } from "~/assets/icons/BookIcon";
import { DropdownIcon } from "~/assets/icons/DropdownIcon";
import { QuestionMarkIcon } from "~/assets/icons/QuestionMarkIcon";
import { useShortcutKeys } from "~/hooks/useShortcutKeys";
import { cn } from "~/utils/cn";
import { Shortcuts } from "~/components/Shortcuts";
import { Popover, PopoverContent, PopoverTrigger } from "../primitives/Popover";
import { ShortcutKey } from "../primitives/ShortcutKey";
import { SimpleTooltip } from "../primitives/Tooltip";
import { SideMenuItem } from "./SideMenuItem";

export function HelpAndFeedback({
  disableShortcut = false,
  isCollapsed = false,
}: {
  disableShortcut?: boolean;
  isCollapsed?: boolean;
  organizationId?: string;
  projectId?: string;
}) {
  const [isHelpMenuOpen, setHelpMenuOpen] = useState(false);
  const helpButtonRef = useRef<HTMLButtonElement>(null);

  useShortcutKeys({
    shortcut: disableShortcut ? undefined : { key: "h", enabledOnInputElements: false },
    action: (e) => {
      e.preventDefault();
      e.stopPropagation();
      setHelpMenuOpen(true);
    },
  });

  return (
    <motion.div
      layout="position"
      transition={{ duration: 0.2, ease: "easeInOut" }}
      className={isCollapsed ? undefined : "min-w-0 flex-1"}
    >
      <Popover open={isHelpMenuOpen} onOpenChange={setHelpMenuOpen}>
        <SimpleTooltip
          button={
            <PopoverTrigger
              ref={helpButtonRef}
              className={cn(
                "group flex h-8 items-center gap-1.5 rounded pl-1.75 pr-2 hover:bg-background-hover focus-custom",
                isCollapsed ? "w-full" : "w-full justify-between"
              )}
            >
              <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
                <QuestionMarkIcon className="size-5 min-w-5 shrink-0 text-success" />
                {/*
                      Width + opacity follow --sm-label-opacity so the label tracks a drag both
                      directions (no CSS transition — it would lag the per-frame writes).
                    */}
                <span
                  className="min-w-0 overflow-hidden whitespace-nowrap text-[0.90625rem] font-medium tracking-[-0.01em] text-text-dimmed group-hover:text-text-bright"
                  style={{
                    maxWidth: "calc(var(--sm-label-opacity, 1) * 150px)",
                    opacity: "var(--sm-label-opacity, 1)",
                  }}
                >
                  Help
                </span>
              </span>
              {/*
                    Hover chevron, only when expanded. Its 16px width follows --sm-label-opacity so
                    an invisible chevron never holds width mid-drag and clips the help icon.
                  */}
              {!isCollapsed && (
                <span
                  className="overflow-hidden opacity-0 group-hover:opacity-100"
                  style={{ maxWidth: "calc(var(--sm-label-opacity, 1) * 16px)" }}
                >
                  <DropdownIcon className="size-4 min-w-4 text-text-dimmed group-hover:text-text-bright" />
                </span>
              )}
            </PopoverTrigger>
          }
          content={
            <span className="flex items-center gap-1">
              Help
              <ShortcutKey shortcut={{ key: "h" }} variant="medium/bright" />
            </span>
          }
          side="right"
          sideOffset={8}
          delayDuration={isCollapsed ? 0 : 500}
          buttonClassName="h-8! w-full"
          asChild
          tabbable
          disableHoverableContent
        />
        <PopoverContent
          className="min-w-56 divide-y divide-grid-bright overflow-y-auto p-0 scrollbar-thin scrollbar-track-transparent scrollbar-thumb-surface-control"
          side={isCollapsed ? "right" : "top"}
          sideOffset={isCollapsed ? 8 : 4}
          align="start"
        >
          <>
            <div className="flex flex-col gap-1 p-1">
              <SideMenuItem
                name="Documentation"
                icon={BookIcon}
                trailingIcon={ArrowUpRightIcon}
                trailingIconClassName="text-text-dimmed"
                to="https://trigger.dev/docs"
                data-action="documentation"
                target="_blank"
              />
            </div>
            <div className="flex flex-col gap-1 p-1">
              <Shortcuts />
            </div>
          </>
        </PopoverContent>
      </Popover>
    </motion.div>
  );
}
