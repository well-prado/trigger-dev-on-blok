// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/primitives/TruncatedCopyableValue.tsx.
import { CopyableText } from "~/components/primitives/CopyableText";
import { SimpleTooltip } from "~/components/primitives/Tooltip";
import { cn } from "~/utils/cn";

export function TruncatedCopyableValue({
  value,
  className,
  length = 8,
}: {
  value: string;
  className?: string;
  length?: number;
}) {
  return (
    <SimpleTooltip
      content={value}
      button={
        <span className={cn("flex h-6 items-center gap-1", className)}>
          <CopyableText value={value.slice(-length)} copyValue={value} className="font-mono" />
        </span>
      }
      asChild
      disableHoverableContent
    />
  );
}
