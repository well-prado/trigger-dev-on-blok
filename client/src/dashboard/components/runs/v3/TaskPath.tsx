// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/runs/v3/TaskPath.tsx.
import { InlineCode, type InlineCodeVariant } from "~/components/code/InlineCode";
import { cn } from "~/utils/cn";

type TaskFileNameProps = {
  fileName: string;
  variant?: InlineCodeVariant;
  className?: string;
};

export function TaskFileName({ variant, fileName, className }: TaskFileNameProps) {
  return (
    <InlineCode variant={variant} className={cn("text-text-dimmed", className)}>
      {`${fileName}`}
    </InlineCode>
  );
}
