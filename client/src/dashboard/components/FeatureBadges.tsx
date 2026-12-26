// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/FeatureBadges.tsx.
import { Badge } from "~/components/primitives/Badge";
import { SimpleTooltip } from "~/components/primitives/Tooltip";
import { cn } from "~/utils/cn";

export function BetaBadge({ inline = false, className }: { inline?: boolean; className?: string }) {
  return (
    <SimpleTooltip
      button={
        <Badge
          variant="extra-small"
          className={cn(
            "system:border-transparent system:bg-blue-500 system:text-white",
            inline ? "inline-grid" : "",
            className
          )}
        >
          Beta
        </Badge>
      }
      content="This feature is in Beta"
      disableHoverableContent
    />
  );
}

export function NewBadge({ inline = false, className }: { inline?: boolean; className?: string }) {
  return (
    <Badge
      variant="extra-small"
      className={cn(
        "text-success system:border-transparent system:bg-success system:text-white",
        inline ? "inline-grid" : "",
        className
      )}
    >
      New
    </Badge>
  );
}

/** For an older way that still works. Name the newer option in `tooltip`. */
export function LegacyBadge({
  tooltip,
  inline = false,
  className,
}: {
  tooltip: string;
  inline?: boolean;
  className?: string;
}) {
  return (
    <SimpleTooltip
      asChild
      button={
        <Badge
          variant="extra-small"
          className={cn(
            "text-text-dimmed system:border-transparent system:bg-charcoal-500 system:text-white",
            inline ? "inline-grid" : "",
            className
          )}
        >
          Legacy
        </Badge>
      }
      content={tooltip}
      disableHoverableContent
    />
  );
}
