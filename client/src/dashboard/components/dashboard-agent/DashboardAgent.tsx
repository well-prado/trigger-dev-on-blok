import type { ReactNode } from "react";

export function DashboardAgent({ children }: { hasAccess?: boolean; promotedPrompt?: unknown; initialUnreadWork?: number; children: ReactNode }) {
  return children;
}
