// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/navigation/AccountSideMenu.tsx.
import { ArrowLeftIcon } from "@heroicons/react/24/solid";
import { AvatarCircleIcon } from "~/assets/icons/AvatarCircleIcon";
import { PadlockIcon } from "~/assets/icons/PadlockIcon";
import { ShieldIcon } from "~/assets/icons/ShieldIcon";
import { HelpAndFeedback } from "~/components/navigation/HelpAndFeedbackPopover";
import { SideMenuHeader } from "~/components/navigation/SideMenuHeader";
import { SideMenuItem } from "~/components/navigation/SideMenuItem";
import { LinkButton } from "~/components/primitives/Buttons";
import type { User } from "~/data.gen";
import { cn } from "~/utils/cn";
import { accountPath, accountSecurityPath, personalAccessTokensPath, rootPath } from "~/utils/pathBuilder";

export function AccountSideMenu({ user }: { user: User }) {
  return (
    <div
      className={cn(
        "grid h-full grid-rows-[2.5rem_auto_2.5rem] overflow-hidden border-r border-grid-bright bg-background-bright transition"
      )}
    >
      <div className={cn("flex items-center justify-between p-1 transition")}>
        <LinkButton
          variant="minimal/medium"
          LeadingIcon={ArrowLeftIcon}
          to={rootPath()}
          fullWidth
          textAlignLeft
        >
          <span className="text-text-bright">Back to app</span>
        </LinkButton>
      </div>
      <div className="mb-6 flex grow flex-col overflow-y-auto pl-2.5 pr-0 pt-2 scrollbar-gutter-stable scrollbar-thin scrollbar-track-transparent scrollbar-thumb-surface-control">
        <SideMenuHeader title="Account" />
        <SideMenuItem
          name="Profile"
          icon={AvatarCircleIcon}
          activeIconColor="text-text-bright"
          to={accountPath()}
          data-action="account"
        />
        <SideMenuItem
          name="Personal Access Tokens"
          nameClassName="tracking-[-0.04em]"
          icon={ShieldIcon}
          activeIconColor="text-text-bright"
          to={personalAccessTokensPath()}
          data-action="tokens"
        />
        <SideMenuItem
          name="Security"
          icon={PadlockIcon}
          activeIconColor="text-text-bright"
          to={accountSecurityPath()}
          data-action="security"
        />
      </div>
      <div className="flex w-full items-center justify-between border-t border-grid-bright p-1">
        <HelpAndFeedback />
      </div>
    </div>
  );
}
