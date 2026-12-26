// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/alerts/GatedMenuItem.tsx.
import type { ComponentProps } from "react";
import { Button } from "~/components/primitives/Buttons";
import { DEFAULT_NO_PERMISSION_TOOLTIP } from "~/components/primitives/PermissionButton";
import { PopoverMenuItem } from "~/components/primitives/Popover";

export function GatedMenuItem({
  allowed,
  deniedTooltip = DEFAULT_NO_PERMISSION_TOOLTIP,
  ...props
}: ComponentProps<typeof PopoverMenuItem> & { allowed: boolean; deniedTooltip?: string }) {
  if (allowed) return <PopoverMenuItem {...props} />;
  return (
    <Button
      type="button"
      variant="small-menu-item"
      LeadingIcon={props.icon}
      leadingIconClassName={props.leadingIconClassName}
      fullWidth
      textAlignLeft
      disabled
      tooltip={deniedTooltip}
    >
      {props.title}
    </Button>
  );
}
