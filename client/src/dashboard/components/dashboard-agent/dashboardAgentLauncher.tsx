import type { Shortcut } from "~/hooks/useShortcutKeys";

// Trigger.dev's AI assistant is a service of its cloud. Here it is never there, and what offers it renders nothing.
type Agent = { open: boolean; setOpen(open: boolean): void; openWith(text: string, options?: object): void; openCreateAlert(prefill: object): void; openEditAlert(prefill: object): void; openGroupAlerts(members: object[]): void; unreadWork: number };
export const TOGGLE_PANEL_SHORTCUT: Shortcut = { modifiers: ["mod"], key: "j" };
export const useDashboardAgent = (): Agent | null => null;
export const DashboardAgentLauncher = () => null;
