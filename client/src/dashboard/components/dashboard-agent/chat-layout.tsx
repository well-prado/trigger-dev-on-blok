// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/dashboard-agent/chat-layout.tsx.
import { TextShimmer } from "~/components/primitives/TextShimmer";
import { cn } from "~/utils/cn";

const TURN_BODY_GAP = "space-y-2";
const CHIP_GAP = "gap-1.5";

const BLOCK_LINE_GAP = "space-y-1";
const BLOCK_INSET = "px-3 py-2.5";

export function ChatSystemBlock({
  label,
  icon,
  shimmerLabel,
  children,
  actions,
}: {
  label: string;
  icon?: React.ReactNode;
  /** For a block whose work is still running: the label shimmers instead of wearing a spinner. */
  shimmerLabel?: boolean;
  children: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-md border border-border-bright bg-background-dimmed",
        BLOCK_INSET,
        TURN_BODY_GAP
      )}
    >
      <div className={cn("flex items-center", CHIP_GAP)}>
        {icon}
        <span className="text-xxs font-medium uppercase tracking-wider text-text-dimmed">
          {shimmerLabel ? <TextShimmer>{label}</TextShimmer> : label}
        </span>
      </div>
      <div className={cn("min-w-0", BLOCK_LINE_GAP)}>{children}</div>
      {actions ? <ChatActionsRow>{actions}</ChatActionsRow> : null}
    </div>
  );
}

export function ChatActionsRow({ children }: { children: React.ReactNode }) {
  return <div className="flex shrink-0 flex-wrap items-center gap-1">{children}</div>;
}
