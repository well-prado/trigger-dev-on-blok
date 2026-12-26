// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/primitives/Hint.tsx.
import { Paragraph } from "~/components/primitives/Paragraph";

export function Hint({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <Paragraph variant="extra-small" className={className}>
      {children}
    </Paragraph>
  );
}
