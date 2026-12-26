import { BookOpenIcon } from "@heroicons/react/20/solid";
import { useCallback, type MouseEvent, type ReactNode } from "react";
import { LinkButton } from "~/components/primitives/Buttons";
import { docsPath } from "~/utils/pathBuilder";

/** The documentation of the SDK is Trigger.dev's own, and opens in a tab of its own. */
export function useDocsLink() {
  return useCallback((path: string) => ({ to: docsPath(path), onClick: undefined as ((event: MouseEvent) => void) | undefined }), []);
}
export function DocsHeaderButton({ path, children }: { path: string; children: ReactNode }) {
  return (
    <LinkButton variant="docs/small" LeadingIcon={BookOpenIcon} to={docsPath(path)}>
      {children}
    </LinkButton>
  );
}
export function DocsPanel({ children }: { docsOrigin: string; children: ReactNode }) {
  return children;
}
