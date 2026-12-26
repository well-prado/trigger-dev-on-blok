// The Vercel integration is not part of this server (docs/adr/0003-the-dashboard.md), as in an original that has no Vercel
// credentials: its pages reach these parts, and never show them.
export const VercelSettingsPanel = (_: Record<string, unknown>) => null;
export const VercelOnboardingModal = (_: { onDataReload: (vercelEnvironmentId?: string) => void } & Record<string, unknown>) => null;
