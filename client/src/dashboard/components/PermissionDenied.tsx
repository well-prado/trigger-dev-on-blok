// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/PermissionDenied.tsx.
import { NoSymbolIcon } from "@heroicons/react/20/solid";
import type React from "react";
import { LinkButton } from "~/components/primitives/Buttons";
import { InfoPanel } from "~/components/primitives/InfoPanel";
import { useOptionalOrganization } from "~/hooks/useOrganizations";
import { organizationRolesPath } from "~/utils/pathBuilder";

export function PermissionDenied({ message }: { message: React.ReactNode }) {
  const organization = useOptionalOrganization();

  return (
    <InfoPanel
      icon={NoSymbolIcon}
      iconClassName="text-text-dimmed"
      title="Permission denied"
      accessory={
        organization ? (
          <LinkButton to={organizationRolesPath(organization)} variant="secondary/small">
            View roles
          </LinkButton>
        ) : undefined
      }
    >
      {message}
    </InfoPanel>
  );
}
